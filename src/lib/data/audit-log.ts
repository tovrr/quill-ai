import { recordAction } from "@/lib/agent/action-log";

type AuditAction =
  | "artifact.version.created"
  | "artifact.version.deleted"
  | "mcp.server.created"
  | "mcp.server.updated"
  | "mcp.server.deleted"
  | "mcp.server.connected"
  | "mcp.server.oauth.started"
  | "mcp.server.oauth.connected"
  | "mcp.server.oauth.revoked"
  | "google.connection.created"
  | "google.connection.deleted"
  | "google.drive.created"
  | "google.drive.updated"
  | "google.drive.deleted"
  | "google.docs.created"
  | "google.docs.updated"
  | "google.workspace.rollback"
  | "github.connection.created"
  | "github.connection.deleted"
  | "github.publish.created"
  | "skill.installed"
  | "skill.uninstalled"
  | "skill.config_updated";

export function logAuditEvent(input: {
  action: AuditAction;
  userId: string;
  requestId?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
}): void {
  console.info(
    JSON.stringify({
      event: "audit.log",
      action: input.action,
      userId: input.userId,
      requestId: input.requestId,
      targetId: input.targetId,
      metadata: input.metadata,
      at: new Date().toISOString(),
    })
  );
  // Also kept in the user's agent action log. Best effort: recordAction never throws.
  void recordAction({
    userId: input.userId,
    source: "audit",
    requestId: input.requestId ?? null,
    action: input.action,
    status: "executed",
    argsMasked: input.metadata ?? null,
  });
}