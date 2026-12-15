import { isExecutionAvailable, getExecutionBackend } from "@/lib/execution/service";
import { evaluatePermissionDecision } from "@/lib/ai/killer-autonomy";
import { getKillerById, type Killer } from "@/lib/ai/killers";
import { getSandboxProviderStatus, type SandboxProviderStatus } from "@/lib/execution/providers";

export type PolicyRuntimeInput = {
  killerId?: string;
  webSearchRequested: boolean;
  // Web search turned on by Quill itself (research-intent.ts), not by the user's button. It is
  // never an explicit checkpoint, so an agent whose policy asks for one keeps it off.
  autoWebSearch?: boolean;
  requestedCanvasBuildIntent: boolean;
  inferredCanvasBuildIntent: boolean;
};

export type PolicyRuntimeResult = {
  killer: Killer | null;
  policyWarnings: string[];
  effectiveWebSearchRequested: boolean;
  // True when web search is on only because Quill turned it on.
  webSearchAuto: boolean;
  canvasBuildIntent: boolean;
  sandboxStatus: SandboxProviderStatus | null;
  canRunCode: boolean;
};

export async function evaluatePolicyRuntime(input: PolicyRuntimeInput): Promise<PolicyRuntimeResult> {
  const { killerId, webSearchRequested, requestedCanvasBuildIntent, inferredCanvasBuildIntent } = input;
  const autoWebSearch = Boolean(input.autoWebSearch) && !webSearchRequested;

  const killer = killerId ? getKillerById(killerId) ?? null : null;
  const policyWarnings: string[] = [];

  const webSearchPermission = killer
    ? evaluatePermissionDecision(killer.executionPolicy.permissions.webSearch, {
        explicitUserCheckpoint: webSearchRequested,
        label: "Web search",
      })
    : { allowed: true, requiresCheckpoint: false, reason: null };

  const externalNetworkPermission = killer
    ? evaluatePermissionDecision(killer.executionPolicy.permissions.externalNetwork, {
        explicitUserCheckpoint: webSearchRequested,
        label: "External network access",
      })
    : { allowed: true, requiresCheckpoint: false, reason: null };

  const builderPermission = killer
    ? evaluatePermissionDecision(killer.executionPolicy.permissions.builderActions, {
        explicitUserCheckpoint: requestedCanvasBuildIntent,
        label: "Builder actions",
      })
    : { allowed: true, requiresCheckpoint: false, reason: null };

  const effectiveWebSearchRequested =
    (webSearchRequested || autoWebSearch) && webSearchPermission.allowed && externalNetworkPermission.allowed;
  const webSearchAuto = effectiveWebSearchRequested && !webSearchRequested;
  const canvasBuildIntent = builderPermission.allowed && (requestedCanvasBuildIntent || inferredCanvasBuildIntent);

  for (const permission of [webSearchPermission, externalNetworkPermission]) {
    if (permission.reason && webSearchRequested) {
      policyWarnings.push(permission.reason);
    }
  }

  if (builderPermission.reason && (requestedCanvasBuildIntent || inferredCanvasBuildIntent)) {
    policyWarnings.push(builderPermission.reason);
  }

  const sandboxStatus = killer
    ? await getSandboxProviderStatus(killer.executionPolicy)
    : null;

  const sandboxExecutionPermission = killer
    ? evaluatePermissionDecision(killer.executionPolicy.permissions.sandboxExecution, {
        explicitUserCheckpoint: false,
        label: "Code execution",
      })
    : { allowed: false, requiresCheckpoint: false, reason: null };

  const canRunCode =
    sandboxExecutionPermission.allowed &&
    isExecutionAvailable() &&
    !canvasBuildIntent;

  if (sandboxStatus?.reason) {
    policyWarnings.push(sandboxStatus.reason);
  }

  return {
    killer,
    policyWarnings,
    effectiveWebSearchRequested,
    webSearchAuto,
    canvasBuildIntent,
    sandboxStatus,
    canRunCode,
  };
}
