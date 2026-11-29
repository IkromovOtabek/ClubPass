/** WebSocket hodisa nomlari (PLAN.md, 9-bo'lim). Payload sxemalari keyingi bosqichlarda qo'shiladi. */
export const WsNamespace = {
  Agent: '/agent',
  Admin: '/admin',
} as const;

export const ServerToAgentEvent = {
  QrToken: 'qr.token',
  SessionStart: 'session.start',
  SessionTick: 'session.tick',
  SessionWarning: 'session.warning',
  SessionEnd: 'session.end',
  PcLock: 'pc.lock',
  PcUnlock: 'pc.unlock',
  PcReboot: 'pc.reboot',
} as const;

export const AgentToServerEvent = {
  Hello: 'agent.hello',
  Heartbeat: 'agent.heartbeat',
  SessionEndRequest: 'session.endRequest',
} as const;

export const ServerToAdminEvent = {
  PcStatus: 'pc.status',
  SessionUpdated: 'session.updated',
} as const;

export type ServerToAgentEventName = (typeof ServerToAgentEvent)[keyof typeof ServerToAgentEvent];
export type AgentToServerEventName = (typeof AgentToServerEvent)[keyof typeof AgentToServerEvent];
export type ServerToAdminEventName = (typeof ServerToAdminEvent)[keyof typeof ServerToAdminEvent];
