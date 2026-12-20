import crypto from "node:crypto";
import type {
  AppliedPreference,
  HistoryItem,
  PredictiveEta,
  RouteOption,
  TripProposal,
  VerifiedPlace,
} from "@hariat/shared";
import { getConfig } from "../config/env.js";
import { getDb } from "../db/pool.js";

export interface StoredTripRecord {
  id: string;
  userId: string;
  status: string;
  title: string;
  origin: VerifiedPlace;
  destination: VerifiedPlace;
  objective: string;
  routeOption: RouteOption;
  etaPrediction: PredictiveEta;
  appliedPreferences: AppliedPreference[];
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function recordAddressHistory(userId: string, place: VerifiedPlace): Promise<void> {
  const db = await getDb();
  const cfg = getConfig();
  const expiresAt = new Date(Date.now() + cfg.HISTORY_RETENTION_DAYS * 24 * 3600 * 1000).toISOString();

  await db.query(
    `INSERT INTO address_history (id, user_id, label, address, lat, lng, source_provider, external_place_id, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      crypto.randomUUID(),
      userId,
      place.name,
      place.address,
      place.coords.lat,
      place.coords.lng,
      place.sourceProvider,
      place.externalPlaceId,
      expiresAt,
    ],
  );
}

export async function commitTripFromOption(params: {
  userId: string;
  sessionId: string;
  option: RouteOption;
  objective: string;
  constraints: unknown;
  appliedPreferences: AppliedPreference[];
  existingTripId?: string | null;
}): Promise<StoredTripRecord> {
  const db = await getDb();
  const tripId = params.existingTripId ?? crypto.randomUUID();
  const origin = params.option.stops[0].place;
  const destination = params.option.stops[params.option.stops.length - 1].place;
  const title = `Trip to ${destination.name}`;

  if (params.existingTripId) {
    await db.query(
      `UPDATE trips
       SET title = $1, origin_json = $2::jsonb, destination_json = $3::jsonb,
           objective = $4, constraints_json = $5::jsonb, route_option_json = $6::jsonb,
           eta_prediction_json = $7::jsonb, applied_preferences_json = $8::jsonb,
           status = 'active', confirmed_at = NOW(), updated_at = NOW()
       WHERE id = $9 AND user_id = $10`,
      [
        title,
        JSON.stringify(origin),
        JSON.stringify(destination),
        params.objective,
        JSON.stringify(params.constraints),
        JSON.stringify(params.option),
        JSON.stringify(params.option.predictiveEta),
        JSON.stringify(params.appliedPreferences),
        tripId,
        params.userId,
      ],
    );
    await db.query(`DELETE FROM trip_stops WHERE trip_id = $1`, [tripId]);
  } else {
    await db.query(
      `INSERT INTO trips (
        id, user_id, session_id, status, title, origin_json, destination_json,
        objective, constraints_json, route_option_json, eta_prediction_json,
        applied_preferences_json, confirmed_at
      ) VALUES ($1,$2,$3,'active',$4,$5::jsonb,$6::jsonb,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11::jsonb,NOW())`,
      [
        tripId,
        params.userId,
        params.sessionId,
        title,
        JSON.stringify(origin),
        JSON.stringify(destination),
        params.objective,
        JSON.stringify(params.constraints),
        JSON.stringify(params.option),
        JSON.stringify(params.option.predictiveEta),
        JSON.stringify(params.appliedPreferences),
      ],
    );
  }

  for (const stop of params.option.stops) {
    await db.query(
      `INSERT INTO trip_stops (
        id, trip_id, stop_order, role, place_name, address, lat, lng,
        source_provider, external_place_id, dwell_minutes, metadata_json
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb)`,
      [
        crypto.randomUUID(),
        tripId,
        stop.order,
        stop.role,
        stop.place.name,
        stop.place.address,
        stop.place.coords.lat,
        stop.place.coords.lng,
        stop.place.sourceProvider,
        stop.place.externalPlaceId,
        stop.dwellMinutes,
        JSON.stringify({ category: stop.place.category, accessibilityStatus: stop.place.accessibilityStatus }),
      ],
    );
  }

  await recordAddressHistory(params.userId, destination);
  const stored = await getTripById(params.userId, tripId);
  if (!stored) throw new Error("Failed to reload committed trip.");
  return stored;
}

export async function commitProposal(
  userId: string,
  sessionId: string,
  proposal: TripProposal,
  selectedOptionId?: string,
): Promise<StoredTripRecord> {
  const option =
    proposal.options.find((o) => o.optionId === selectedOptionId) ??
    proposal.options.find((o) => o.optionId === proposal.recommendedOptionId) ??
    proposal.options[0];

  return commitTripFromOption({
    userId,
    sessionId,
    option,
    objective: option.objective,
    constraints: proposal.intent.constraints,
    appliedPreferences: proposal.appliedPreferences,
    existingTripId: proposal.isModification ? proposal.parentTripId : null,
  });
}

function mapTripRow(row: Record<string, unknown>): StoredTripRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    status: String(row.status),
    title: String(row.title),
    origin: row.origin_json as VerifiedPlace,
    destination: row.destination_json as VerifiedPlace,
    objective: String(row.objective),
    routeOption: row.route_option_json as RouteOption,
    etaPrediction: row.eta_prediction_json as PredictiveEta,
    appliedPreferences: (row.applied_preferences_json ?? []) as AppliedPreference[],
    confirmedAt: row.confirmed_at ? new Date(String(row.confirmed_at)).toISOString() : null,
    createdAt: new Date(String(row.created_at)).toISOString(),
    updatedAt: new Date(String(row.updated_at)).toISOString(),
  };
}

export async function listTrips(userId: string): Promise<StoredTripRecord[]> {
  const db = await getDb();
  const res = await db.query(
    `SELECT * FROM trips WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 50`,
    [userId],
  );
  return res.rows.map(mapTripRow);
}

export async function getTripById(userId: string, tripId: string): Promise<StoredTripRecord | null> {
  const db = await getDb();
  const res = await db.query(
    `SELECT * FROM trips WHERE id = $1 AND user_id = $2 LIMIT 1`,
    [tripId, userId],
  );
  if (res.rows.length === 0) return null;
  return mapTripRow(res.rows[0]);
}

export async function updateTripRoute(
  userId: string,
  tripId: string,
  routeOption: RouteOption,
): Promise<StoredTripRecord | null> {
  const db = await getDb();
  const res = await db.query(
    `UPDATE trips
     SET route_option_json = $1::jsonb, eta_prediction_json = $2::jsonb, updated_at = NOW()
     WHERE id = $3 AND user_id = $4
     RETURNING *`,
    [JSON.stringify(routeOption), JSON.stringify(routeOption.predictiveEta), tripId, userId],
  );
  if (res.rows.length === 0) return null;
  return mapTripRow(res.rows[0]);
}

export async function deleteTrip(userId: string, tripId: string): Promise<boolean> {
  const db = await getDb();
  const res = await db.query(`DELETE FROM trips WHERE id = $1 AND user_id = $2`, [tripId, userId]);
  return res.rowCount > 0;
}

export async function listAddressHistory(userId: string): Promise<HistoryItem[]> {
  const db = await getDb();
  const res = await db.query(
    `SELECT id, label, address, lat, lng, source_provider, external_place_id, expires_at, created_at
     FROM address_history
     WHERE user_id = $1 AND expires_at > NOW()
     ORDER BY created_at DESC
     LIMIT 50`,
    [userId],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    label: String(r.label),
    address: String(r.address),
    coords: { lat: Number(r.lat), lng: Number(r.lng) },
    sourceProvider: String(r.source_provider),
    externalPlaceId: String(r.external_place_id),
    expiresAt: new Date(String(r.expires_at)).toISOString(),
    createdAt: new Date(String(r.created_at)).toISOString(),
  }));
}

export async function deleteAddressHistoryItem(userId: string, id: string): Promise<boolean> {
  const db = await getDb();
  const res = await db.query(`DELETE FROM address_history WHERE id = $1 AND user_id = $2`, [id, userId]);
  return res.rowCount > 0;
}

export async function deleteAllAddressHistory(userId: string): Promise<number> {
  const db = await getDb();
  const res = await db.query(`DELETE FROM address_history WHERE user_id = $1`, [userId]);
  return res.rowCount;
}
