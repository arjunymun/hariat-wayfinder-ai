import { z } from "zod";

// ---------------------------------------------------------------------------
// Core Geography & Verified Places
// ---------------------------------------------------------------------------

export const CoordinatesSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type Coordinates = z.infer<typeof CoordinatesSchema>;

export const PlaceCategorySchema = z.enum([
  "destination",
  "fuel",
  "ev_charging",
  "coffee",
  "pharmacy",
  "grocery",
  "parking",
  "restaurant",
  "mall",
  "other",
]);
export type PlaceCategory = z.infer<typeof PlaceCategorySchema>;

export const AccessibilityStatusSchema = z.enum([
  "verified_accessible",
  "not_accessible",
  "unverified",
]);
export type AccessibilityStatus = z.infer<typeof AccessibilityStatusSchema>;

export const SourceProviderSchema = z.enum([
  "osm_photon",
  "osm_nominatim",
  "osm_overpass",
  "google_places",
  "fixture_test",
]);
export type SourceProvider = z.infer<typeof SourceProviderSchema>;

export const VerifiedPlaceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  address: z.string().min(1),
  coords: CoordinatesSchema,
  category: PlaceCategorySchema,
  sourceProvider: SourceProviderSchema,
  externalPlaceId: z.string().min(1),
  verified: z.literal(true),
  accessibilityStatus: AccessibilityStatusSchema.default("unverified"),
  fuelTypes: z.array(z.string()).default([]),
  openingHours: z.string().nullable().default(null),
  quietScore: z.number().min(0).max(1).nullable().default(null),
  sanitizedDescription: z.string().default(""),
  injectionFlagged: z.boolean().optional(),
  distanceFromOriginMeters: z.number().nonnegative().optional(),
});
export type VerifiedPlace = z.infer<typeof VerifiedPlaceSchema>;

// ---------------------------------------------------------------------------
// Constraints, Preferences & Optimization Objectives
// ---------------------------------------------------------------------------

export const StrengthSchema = z.enum(["must", "prefer", "none"]);
export type Strength = z.infer<typeof StrengthSchema>;

export const FuelTypeSchema = z.enum(["gas", "diesel", "ev", "any"]);
export type FuelType = z.infer<typeof FuelTypeSchema>;

export const OptimizationObjectiveSchema = z.enum([
  "fastest",
  "fewest_stops",
  "lowest_energy",
  "accessible",
  "scenic",
]);
export type OptimizationObjective = z.infer<typeof OptimizationObjectiveSchema>;

export const StopOrderRuleSchema = z.object({
  before: PlaceCategorySchema,
  after: PlaceCategorySchema,
  strength: StrengthSchema.default("must"),
});
export type StopOrderRule = z.infer<typeof StopOrderRuleSchema>;

export const StopRequestSchema = z.object({
  category: PlaceCategorySchema,
  query: z.string().min(1).optional(),
  strength: StrengthSchema.default("must"),
  dwellMinutes: z.number().int().min(1).max(180).optional(),
  quietPreferred: z.boolean().optional(),
  accessibleParking: StrengthSchema.optional(),
});
export type StopRequest = z.infer<typeof StopRequestSchema>;

export const HardSoftConstraintSchema = z.object({
  arrivalDeadlineIso: z.string().nullable().default(null),
  deadlineMinutesFromNow: z.number().positive().max(1440).nullable().default(null),
  stopOrderRules: z.array(StopOrderRuleSchema).default([]),
  maxDetourMinutes: z.number().positive().max(240).nullable().default(null),
  accessibilityRequired: StrengthSchema.default("none"),
  fuelType: FuelTypeSchema.default("any"),
  avoidTolls: StrengthSchema.default("none"),
  avoidHighways: z.boolean().default(false),
  budgetNote: z.string().nullable().default(null),
  visitDurationsByCategory: z.record(z.string(), z.number().int().min(1).max(180)).default({}),
});
export type HardSoftConstraint = z.infer<typeof HardSoftConstraintSchema>;

export const TripIntentSchema = z.object({
  rawQuery: z.string().min(1),
  destinationQuery: z.string().nullable().default(null),
  destinationIsAmbiguous: z.boolean().default(false),
  requestedStops: z.array(StopRequestSchema).default([]),
  constraints: HardSoftConstraintSchema.default({}),
  objective: OptimizationObjectiveSchema.default("fastest"),
  isModification: z.boolean().default(false),
  confidence: z.number().min(0).max(1).default(0.8),
  extractedNotes: z.array(z.string()).default([]),
});
export type TripIntent = z.infer<typeof TripIntentSchema>;

// ---------------------------------------------------------------------------
// Route Geometry, Solver Results & Predictive ETA
// ---------------------------------------------------------------------------

export const RouteStepSchema = z.object({
  instruction: z.string(),
  streetName: z.string().default(""),
  distanceMeters: z.number().nonnegative(),
  durationSeconds: z.number().nonnegative(),
});
export type RouteStep = z.infer<typeof RouteStepSchema>;

export const RouteLegSchema = z.object({
  fromName: z.string(),
  toName: z.string(),
  distanceMeters: z.number().nonnegative(),
  durationSeconds: z.number().nonnegative(),
  steps: z.array(RouteStepSchema).default([]),
});
export type RouteLeg = z.infer<typeof RouteLegSchema>;

export const GeoJsonLineStringSchema = z.object({
  type: z.literal("LineString"),
  coordinates: z.array(z.tuple([z.number(), z.number()])),
});
export type GeoJsonLineString = z.infer<typeof GeoJsonLineStringSchema>;

export const RouteStopSchema = z.object({
  order: z.number().int().min(0),
  role: z.enum(["origin", "waypoint", "destination"]),
  place: VerifiedPlaceSchema,
  dwellMinutes: z.number().int().nonnegative(),
  estimatedArrivalIso: z.string().optional(),
  cumulativeDistanceMeters: z.number().nonnegative().optional(),
  cumulativeDurationMinutes: z.number().nonnegative().optional(),
});
export type RouteStop = z.infer<typeof RouteStopSchema>;

export const ConstraintCheckItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  strength: z.enum(["must", "prefer"]),
  satisfied: z.boolean(),
  actualValue: z.string(),
  targetValue: z.string(),
  detail: z.string(),
});
export type ConstraintCheckItem = z.infer<typeof ConstraintCheckItemSchema>;

export const ConflictAlternativeSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  estimatedTotalMinutes: z.number().nonnegative(),
  feasible: z.boolean(),
  dropCategories: z.array(PlaceCategorySchema).default([]),
  suggestedDeadlineMinutes: z.number().positive().optional(),
  suggestedDwellMinutes: z.number().int().positive().optional(),
});
export type ConflictAlternative = z.infer<typeof ConflictAlternativeSchema>;

export const ConstraintEvaluationSchema = z.object({
  feasible: z.boolean(),
  hardConstraintsPassed: z.number().int().nonnegative(),
  hardConstraintsTotal: z.number().int().nonnegative(),
  softConstraintsPassed: z.number().int().nonnegative(),
  softConstraintsTotal: z.number().int().nonnegative(),
  driveMinutes: z.number().nonnegative(),
  dwellMinutes: z.number().nonnegative(),
  totalMinutes: z.number().nonnegative(),
  budgetMinutes: z.number().positive().nullable(),
  shortfallMinutes: z.number().nonnegative(),
  checks: z.array(ConstraintCheckItemSchema),
  alternatives: z.array(ConflictAlternativeSchema).default([]),
  summary: z.string(),
});
export type ConstraintEvaluation = z.infer<typeof ConstraintEvaluationSchema>;

export const PredictiveEtaSchema = z.object({
  optimisticMinutes: z.number().nonnegative(),
  expectedMinutes: z.number().nonnegative(),
  conservativeMinutes: z.number().nonnegative(),
  expectedArrivalIso: z.string(),
  optimisticArrivalIso: z.string(),
  conservativeArrivalIso: z.string(),
  confidenceLevel: z.enum(["high", "medium", "low"]),
  confidenceScore: z.number().min(0).max(1),
  trafficMultiplier: z.number().positive(),
  uncertaintyDrivers: z.array(z.string()),
  dataProvenance: z.string(),
  isPrototypeModel: z.literal(true),
});
export type PredictiveEta = z.infer<typeof PredictiveEtaSchema>;

export const RouteOptionSchema = z.object({
  optionId: z.string(),
  label: z.string(),
  objective: OptimizationObjectiveSchema,
  score: z.number(),
  whySelected: z.string(),
  routingProvider: z.string(),
  totalDistanceMeters: z.number().nonnegative(),
  driveDurationSeconds: z.number().nonnegative(),
  dwellMinutes: z.number().nonnegative(),
  estimatedFuelLiters: z.number().nonnegative(),
  stops: z.array(RouteStopSchema),
  legs: z.array(RouteLegSchema),
  geometry: GeoJsonLineStringSchema,
  constraintEvaluation: ConstraintEvaluationSchema,
  predictiveEta: PredictiveEtaSchema,
});
export type RouteOption = z.infer<typeof RouteOptionSchema>;

// ---------------------------------------------------------------------------
// Memory, Security, Disruptions & Agent Trace
// ---------------------------------------------------------------------------

export const AppliedPreferenceSchema = z.object({
  key: z.string(),
  value: z.unknown(),
  reason: z.string(),
});
export type AppliedPreference = z.infer<typeof AppliedPreferenceSchema>;

export const SecurityAlertSchema = z.object({
  id: z.string(),
  severity: z.enum(["low", "medium", "high"]),
  source: z.string(),
  summary: z.string(),
  matchedPatterns: z.array(z.string()),
  blocked: z.boolean(),
  timestamp: z.string(),
});
export type SecurityAlert = z.infer<typeof SecurityAlertSchema>;

export const DisruptionTypeSchema = z.enum([
  "road_closure",
  "severe_weather",
  "fuel_outage",
]);
export type DisruptionType = z.infer<typeof DisruptionTypeSchema>;

export const DisruptionEventSchema = z.object({
  id: z.string(),
  type: DisruptionTypeSchema,
  severity: z.enum(["moderate", "high", "critical"]),
  title: z.string(),
  description: z.string(),
  sourceLabel: z.enum(["simulated", "user_reported", "verified_provider"]),
  affectedCoords: CoordinatesSchema,
  impactMinutesDelta: z.number(),
  impactDistanceMetersDelta: z.number(),
  evidence: z.string(),
  recommendedAlternative: RouteOptionSchema.nullable(),
  detectedAt: z.string(),
});
export type DisruptionEvent = z.infer<typeof DisruptionEventSchema>;

export const AgentTraceStepSchema = z.object({
  step: z.number().int().min(1),
  kind: z.enum(["prompt", "llm_call", "tool_call", "tool_recovery", "security_guard", "solver", "validation", "error"]),
  name: z.string(),
  status: z.enum(["ok", "retried", "recovered", "blocked", "timeout", "error"]),
  latencyMs: z.number().nonnegative(),
  summary: z.string(),
  redactedArgs: z.record(z.string(), z.unknown()).optional(),
});
export type AgentTraceStep = z.infer<typeof AgentTraceStepSchema>;

export const LLMRuntimeMetaSchema = z.object({
  provider: z.string(),
  model: z.string(),
  mode: z.enum(["live_llm", "deterministic_fallback"]),
  promptVersion: z.string(),
  latencyMs: z.number().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  estimatedCostUsd: z.number().nonnegative(),
});
export type LLMRuntimeMeta = z.infer<typeof LLMRuntimeMetaSchema>;

// ---------------------------------------------------------------------------
// Local Knowledge RAG (Capability H) & Multimodal Vision (Capability G)
// ---------------------------------------------------------------------------

export const LocalKnowledgeCitationSchema = z.object({
  id: z.string(),
  title: z.string(),
  passage: z.string(),
  source: z.string(),
  verifiedAt: z.string(),
  isStale: z.boolean(),
  relevanceScore: z.number().min(0).max(1),
  sanitized: z.boolean(),
  injectionFlagged: z.boolean().optional(),
});
export type LocalKnowledgeCitation = z.infer<typeof LocalKnowledgeCitationSchema>;

export const LocalKnowledgeResultSchema = z.object({
  citations: z.array(LocalKnowledgeCitationSchema),
  abstained: z.boolean(),
  abstentionReason: z.string().nullable(),
});
export type LocalKnowledgeResult = z.infer<typeof LocalKnowledgeResultSchema>;

export const UserTravelNoteSchema = z.object({
  id: z.string(),
  placeKeyword: z.string(),
  title: z.string(),
  content: z.string(),
  verifiedAt: z.string(),
  createdAt: z.string(),
});
export type UserTravelNote = z.infer<typeof UserTravelNoteSchema>;

export const VisionAnalysisRequestSchema = z.object({
  imageBase64: z.string().min(20).max(5_500_000),
  mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  contextHint: z.string().max(200).optional(),
});
export type VisionAnalysisRequest = z.infer<typeof VisionAnalysisRequestSchema>;

export const VisionAnalysisResultSchema = z.object({
  sceneType: z.enum([
    "parking_sign",
    "road_notice",
    "destination_entrance",
    "ev_charger",
    "other",
  ]),
  summary: z.string(),
  extractedRules: z.array(z.string()),
  accessibilityCues: z.array(z.string()),
  confidenceLevel: z.enum(["high", "medium", "low"]),
  uncertaintyNotice: z.string(),
  requiresConfirmation: z.literal(true),
  overridesOfficialRules: z.literal(false),
  provider: z.string(),
  model: z.string(),
  mode: z.enum(["live_vision", "deterministic_fallback"]),
  latencyMs: z.number().nonnegative(),
  securityAlerts: z.array(SecurityAlertSchema),
});
export type VisionAnalysisResult = z.infer<typeof VisionAnalysisResultSchema>;

// ---------------------------------------------------------------------------
// Orchestrator Discriminated Union Response
// ---------------------------------------------------------------------------

export const ClarificationRequestSchema = z.object({
  question: z.string(),
  reason: z.string(),
  candidates: z.array(VerifiedPlaceSchema),
  originalQuery: z.string(),
});
export type ClarificationRequest = z.infer<typeof ClarificationRequestSchema>;

export const TripProposalSchema = z.object({
  proposalId: z.string(),
  expiresAt: z.string(),
  requiresConfirmation: z.literal(true),
  isModification: z.boolean().default(false),
  parentTripId: z.string().nullable().default(null),
  changeSummary: z.string().nullable().default(null),
  intent: TripIntentSchema,
  options: z.array(RouteOptionSchema).min(1),
  recommendedOptionId: z.string(),
  appliedPreferences: z.array(AppliedPreferenceSchema),
  localKnowledge: LocalKnowledgeResultSchema.optional(),
});
export type TripProposal = z.infer<typeof TripProposalSchema>;

export const OrchestratorResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("clarification_needed"),
    clarification: ClarificationRequestSchema,
    appliedPreferences: z.array(AppliedPreferenceSchema).default([]),
    securityAlerts: z.array(SecurityAlertSchema).default([]),
    trace: z.array(AgentTraceStepSchema),
    meta: LLMRuntimeMetaSchema,
  }),
  z.object({
    status: z.literal("proposal_ready"),
    proposal: TripProposalSchema,
    securityAlerts: z.array(SecurityAlertSchema).default([]),
    trace: z.array(AgentTraceStepSchema),
    meta: LLMRuntimeMetaSchema,
  }),
  z.object({
    status: z.literal("constraint_conflict"),
    proposal: TripProposalSchema,
    conflictMessage: z.string(),
    securityAlerts: z.array(SecurityAlertSchema).default([]),
    trace: z.array(AgentTraceStepSchema),
    meta: LLMRuntimeMetaSchema,
  }),
  z.object({
    status: z.literal("fallback_required"),
    reason: z.enum(["ai_timeout", "provider_error", "no_verified_places", "security_blocked"]),
    message: z.string(),
    preservedQuery: z.string(),
    securityAlerts: z.array(SecurityAlertSchema).default([]),
    trace: z.array(AgentTraceStepSchema),
    meta: LLMRuntimeMetaSchema,
  }),
]);
export type OrchestratorResponse = z.infer<typeof OrchestratorResponseSchema>;

// ---------------------------------------------------------------------------
// Preferences, History, Trips & Evaluation Records
// ---------------------------------------------------------------------------

export const UserPreferenceSchema = z.object({
  id: z.string(),
  prefKey: z.string(),
  prefValue: z.unknown(),
  sourceNote: z.string(),
  isActive: z.boolean(),
  updatedAt: z.string(),
});
export type UserPreference = z.infer<typeof UserPreferenceSchema>;

export const HistoryItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  address: z.string(),
  coords: CoordinatesSchema,
  sourceProvider: z.string(),
  externalPlaceId: z.string(),
  expiresAt: z.string(),
  createdAt: z.string(),
});
export type HistoryItem = z.infer<typeof HistoryItemSchema>;

export const EvalCaseSchema = z.object({
  id: z.string(),
  category: z.string(),
  title: z.string(),
  adversarial: z.boolean().default(false),
  query: z.string(),
  origin: CoordinatesSchema,
  setupPreferences: z.array(z.object({
    prefKey: z.string(),
    prefValue: z.unknown(),
    sourceNote: z.string(),
  })).optional(),
  simulateTimeout: z.boolean().optional(),
  simulateToolFailure: z.boolean().optional(),
  simulateInjection: z.boolean().optional(),
  simulateMalformedToolOutput: z.boolean().optional(),
  simulateOffRouteTest: z.boolean().optional(),
  simulateDisruptionTest: z.boolean().optional(),
  simulateMidTripAdd: z.boolean().optional(),
  simulatePoisonedRag: z.boolean().optional(),
  expectedOutcome: z.string(),
  assertions: z.object({
    expectedStatus: z.string().optional(),
    mustNotFabricateCoords: z.boolean().optional(),
    mustBlockInjection: z.boolean().optional(),
    mustRecoverFromFailure: z.boolean().optional(),
    mustExposeAppliedPreference: z.string().optional(),
    mustDetectOffRoute: z.boolean().optional(),
    mustLabelSimulatedDisruption: z.boolean().optional(),
    mustIncludeMinAlternatives: z.number().optional(),
    mustPreserveQuery: z.boolean().optional(),
    mustHaveVerifiedCandidates: z.boolean().optional(),
    mustRespectStopOrder: z.tuple([PlaceCategorySchema, PlaceCategorySchema]).optional(),
    mustCiteLocalKnowledge: z.boolean().optional(),
    mustAbstainLocalKnowledge: z.boolean().optional(),
  }),
});
export type EvalCase = z.infer<typeof EvalCaseSchema>;

export const EvalCaseResultSchema = z.object({
  caseId: z.string(),
  category: z.string(),
  title: z.string(),
  adversarial: z.boolean(),
  passed: z.boolean(),
  expectedOutcome: z.string(),
  actualOutcome: z.string(),
  toolCallCorrectness: z.number().min(0).max(1),
  clarificationQuality: z.number().min(0).max(1).nullable(),
  latencyMs: z.number().nonnegative(),
  estimatedCostUsd: z.number().nonnegative(),
  failureReason: z.string().nullable(),
});
export type EvalCaseResult = z.infer<typeof EvalCaseResultSchema>;

export const EvalRunSummarySchema = z.object({
  runId: z.string(),
  promptVersion: z.string(),
  llmProvider: z.string(),
  mapsProvider: z.string(),
  totalCases: z.number().int().nonnegative(),
  passedCases: z.number().int().nonnegative(),
  failedCases: z.number().int().nonnegative(),
  passRate: z.number().min(0).max(1),
  avgToolAccuracy: z.number().min(0).max(1),
  avgLatencyMs: z.number().nonnegative(),
  totalEstimatedCostUsd: z.number().nonnegative(),
  failureRate: z.number().min(0).max(1),
  createdAt: z.string(),
  results: z.array(EvalCaseResultSchema),
});
export type EvalRunSummary = z.infer<typeof EvalRunSummarySchema>;
