import crypto from "node:crypto";
import type { AppliedPreference, TripIntent, UserPreference } from "@hariat/shared";
import { getDb } from "../db/pool.js";

/**
 * Privacy-Aware Persistent Trip Memory Service (Capability D).
 * Stores ONLY explicit user-provided preferences in `user_preferences`,
 * completely separated from short-lived `sessions`. Never infers sensitive traits.
 */
export async function listPreferences(userId: string): Promise<UserPreference[]> {
  const db = await getDb();
  const res = await db.query<{
    id: string;
    pref_key: string;
    pref_value: unknown;
    source_note: string;
    is_active: boolean;
    updated_at: string;
  }>(
    `SELECT id, pref_key, pref_value, source_note, is_active, updated_at
     FROM user_preferences
     WHERE user_id = $1
     ORDER BY pref_key ASC`,
    [userId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    prefKey: r.pref_key,
    prefValue: r.pref_value,
    sourceNote: r.source_note,
    isActive: r.is_active,
    updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

export async function upsertPreference(params: {
  userId: string;
  prefKey: string;
  prefValue: unknown;
  sourceNote?: string;
  isActive?: boolean;
}): Promise<UserPreference> {
  const db = await getDb();
  const id = crypto.randomUUID();
  const safeKey = params.prefKey.trim().toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 48);
  const note = (params.sourceNote ?? "Explicitly saved by user").slice(0, 200);
  const active = params.isActive ?? true;

  const res = await db.query<{
    id: string;
    pref_key: string;
    pref_value: unknown;
    source_note: string;
    is_active: boolean;
    updated_at: string;
  }>(
    `INSERT INTO user_preferences (id, user_id, pref_key, pref_value, source_note, is_active, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, NOW())
     ON CONFLICT (user_id, pref_key)
     DO UPDATE SET pref_value = EXCLUDED.pref_value,
                   source_note = EXCLUDED.source_note,
                   is_active = EXCLUDED.is_active,
                   updated_at = NOW()
     RETURNING id, pref_key, pref_value, source_note, is_active, updated_at`,
    [id, params.userId, safeKey, JSON.stringify(params.prefValue), note, active],
  );

  const r = res.rows[0];
  return {
    id: r.id,
    prefKey: r.pref_key,
    prefValue: r.pref_value,
    sourceNote: r.source_note,
    isActive: r.is_active,
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

export async function deletePreference(userId: string, prefKey: string): Promise<boolean> {
  const db = await getDb();
  const res = await db.query(
    `DELETE FROM user_preferences WHERE user_id = $1 AND pref_key = $2`,
    [userId, prefKey],
  );
  return res.rowCount > 0;
}

/**
 * Selective memory retrieval: retrieves ONLY active preferences relevant to
 * the parsed trip intent, and returns explicit reasons so the UI can expose them.
 */
export async function retrieveRelevantPreferences(
  userId: string,
  intent: TripIntent,
): Promise<{ applied: AppliedPreference[]; enrichedIntent: TripIntent }> {
  const prefs = (await listPreferences(userId)).filter((p) => p.isActive);
  const applied: AppliedPreference[] = [];
  const enriched: TripIntent = {
    ...intent,
    constraints: {
      ...intent.constraints,
      visitDurationsByCategory: { ...intent.constraints.visitDurationsByCategory },
    },
  };

  for (const pref of prefs) {
    if (pref.prefKey === "avoid_tolls" && Boolean(pref.prefValue) && enriched.constraints.avoidTolls === "none") {
      enriched.constraints.avoidTolls = "prefer";
      applied.push({
        key: pref.prefKey,
        value: pref.prefValue,
        reason: "Applied saved preference to avoid toll roads.",
      });
    } else if (
      pref.prefKey === "accessibility_required" &&
      Boolean(pref.prefValue) &&
      enriched.constraints.accessibilityRequired === "none"
    ) {
      enriched.constraints.accessibilityRequired = "must";
      applied.push({
        key: pref.prefKey,
        value: pref.prefValue,
        reason: "Applied saved accessibility requirement for all stops.",
      });
    } else if (pref.prefKey === "fuel_type" && typeof pref.prefValue === "string") {
      const hasFuelStop = enriched.requestedStops.some(
        (s) => s.category === "fuel" || s.category === "ev_charging",
      );
      if (hasFuelStop && enriched.constraints.fuelType === "any") {
        const val = pref.prefValue as TripIntent["constraints"]["fuelType"];
        enriched.constraints.fuelType = val;
        if (val === "ev") {
          enriched.requestedStops = enriched.requestedStops.map((s) =>
            s.category === "fuel" ? { ...s, category: "ev_charging", dwellMinutes: 15 } : s,
          );
        }
        applied.push({
          key: pref.prefKey,
          value: val,
          reason: `Applied saved ${val.toUpperCase()} fuel/charging preference to your stop.`,
        });
      }
    } else if (
      pref.prefKey === "optimization_priority" &&
      typeof pref.prefValue === "string" &&
      ["fastest", "fewest_stops", "lowest_energy", "accessible", "scenic"].includes(pref.prefValue)
    ) {
      if (enriched.objective === "fastest" && pref.prefValue !== "fastest") {
        enriched.objective = pref.prefValue as TripIntent["objective"];
        applied.push({
          key: pref.prefKey,
          value: pref.prefValue,
          reason: `Prioritized "${pref.prefValue}" routes per saved preference.`,
        });
      }
    } else if (
      pref.prefKey === "default_dwell_minutes" &&
      typeof pref.prefValue === "number" &&
      pref.prefValue > 0 &&
      enriched.requestedStops.length > 0
    ) {
      for (const stop of enriched.requestedStops) {
        if (!enriched.constraints.visitDurationsByCategory[stop.category]) {
          enriched.constraints.visitDurationsByCategory[stop.category] = Math.round(pref.prefValue);
        }
      }
      applied.push({
        key: pref.prefKey,
        value: pref.prefValue,
        reason: `Used saved ${pref.prefValue}-min default dwell time for stops.`,
      });
    }
  }

  return { applied, enrichedIntent: enriched };
}
