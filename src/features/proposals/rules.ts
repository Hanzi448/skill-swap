export type ProposalAction = "ACCEPT" | "REJECT" | "COUNTER" | "WITHDRAW" | "CANCEL";
export type ProposalStatus = "PENDING" | "ACCEPTED" | "REJECTED" | "WITHDRAWN" | "EXPIRED" | "CANCELLED";

/** Expiry belongs to the root, so counteroffers never extend it. */
export function effectiveStatus(status: ProposalStatus, expiresAt: Date, now: Date): ProposalStatus {
  return status === "PENDING" && expiresAt <= now ? "EXPIRED" : status;
}

export function canAct(input: {
  action: ProposalAction;
  status: ProposalStatus;
  actorId: string;
  authorId: string;
  isParticipant: boolean;
  sessionCompleted: boolean;
}): boolean {
  if (!input.isParticipant) return false;
  if (input.action === "CANCEL") return input.status === "ACCEPTED" && !input.sessionCompleted;
  if (input.status !== "PENDING") return false;
  return input.action === "WITHDRAW" ? input.actorId === input.authorId : input.actorId !== input.authorId;
}
