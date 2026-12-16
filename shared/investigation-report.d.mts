export const REPORT_VERSION: "nv-investigation/2.1";
export interface ValidationIssue {
  state: "blocked" | "warning";
  code: string;
  item_id: string | null;
}
export interface ReportValidation {
  state: "blocked" | "validated";
  issues: ValidationIssue[];
}
export interface InvestigationPreview {
  report_id: string | null;
  transform_version: string;
  validation: ReportValidation;
  features: import("geojson").Feature<import("geojson").Geometry>[];
  excluded: ValidationIssue[];
  publication: { state: string; scope: string };
}
export function canonicalJSON(value: unknown): string;
export function contentHash(value: unknown): Promise<string>;
export function validateInvestigation(
  value: unknown,
  options?: { draft?: boolean },
): ReportValidation;
export function buildInvestigationReport(
  legacy: any,
  options: {
    startedAt?: string;
    completedAt: string;
    inputHash?: string | null;
  },
): Promise<any>;
export function previewInvestigation(report: any): InvestigationPreview;
