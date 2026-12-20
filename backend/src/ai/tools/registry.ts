import { z } from "zod";
import { CoordinatesSchema, PlaceCategorySchema } from "@hariat/shared";

/**
 * Strict server-side tool allow-list (Capabilities A & J).
 * The LLM can NEVER execute arbitrary SQL, shell commands, or external URLs.
 */
export const ALLOWED_TOOLS = new Set<string>([
  "geocode_place",
  "search_nearby_places",
  "compute_route",
  "estimate_stop_duration",
  "evaluate_constraints",
  "get_user_preferences",
  "retrieve_local_knowledge",
  "save_trip",
]);

export const ToolArgSchemas = {
  geocode_place: z.object({
    query: z.string().min(1).max(200),
    near: CoordinatesSchema.optional(),
    limit: z.number().int().min(1).max(10).default(5),
  }),
  search_nearby_places: z.object({
    near: CoordinatesSchema,
    category: PlaceCategorySchema,
    query: z.string().max(120).optional(),
    radiusMeters: z.number().min(200).max(50000).default(15000),
    limit: z.number().int().min(1).max(10).default(5),
  }),
  compute_route: z.object({
    waypoints: z
      .array(
        z.object({
          name: z.string().min(1).max(120),
          coords: CoordinatesSchema,
        }),
      )
      .min(2)
      .max(10),
    avoidTolls: z.boolean().optional(),
    avoidHighways: z.boolean().optional(),
  }),
  estimate_stop_duration: z.object({
    category: PlaceCategorySchema,
    explicitMinutes: z.number().int().min(1).max(180).optional(),
  }),
  evaluate_constraints: z.object({
    totalDistanceMeters: z.number().nonnegative(),
    driveDurationSeconds: z.number().nonnegative(),
  }),
  get_user_preferences: z.object({
    intentSummary: z.string().max(200).optional(),
  }),
  retrieve_local_knowledge: z.object({
    queryTerms: z.string().min(1).max(300),
  }),
  save_trip: z.object({
    proposalId: z.string().uuid(),
    userConfirmed: z.literal(true),
    selectedOptionId: z.string().optional(),
  }),
} as const;

export const TOOL_DEFINITIONS_DOC = [
  {
    name: "geocode_place",
    description: "Resolve a destination or landmark to verified coordinates using the configured Maps provider.",
    sideEffect: "none",
  },
  {
    name: "search_nearby_places",
    description: "Search verified candidate POIs (fuel, EV, coffee, pharmacy) near a corridor coordinate.",
    sideEffect: "none",
  },
  {
    name: "compute_route",
    description: "Compute road polyline, distance, duration, and legs across ordered waypoints.",
    sideEffect: "none",
  },
  {
    name: "estimate_stop_duration",
    description: "Deterministic dwell-time estimation based on stop category and user preferences.",
    sideEffect: "none",
  },
  {
    name: "evaluate_constraints",
    description: "Deterministic hard/soft constraint solver and conflict-alternative generator (zero LLM math).",
    sideEffect: "none",
  },
  {
    name: "get_user_preferences",
    description: "Selectively retrieve explicit active preferences for the authenticated session user.",
    sideEffect: "none",
  },
  {
    name: "retrieve_local_knowledge",
    description: "Retrieve cited, fresh local notes and user-provided travel tips (untrusted data sanitized).",
    sideEffect: "none",
  },
  {
    name: "save_trip",
    description: "Commit a validated TripProposal into PostgreSQL. REQUIRES explicit userConfirmed=true.",
    sideEffect: "db_write_gated",
  },
];
