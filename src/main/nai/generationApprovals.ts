import { randomUUID } from 'crypto';
import type { GenerationQueuePlan } from '../../workspaceGeneration';
import { GenerationError } from './generationRequest';
import type { Prepared, Reservation } from './generationRequest';

// An approval is consumed synchronously before a transport can start.
export class GenerationApprovals {
  private prepared?: Prepared;
  private runningQueueTicket?: string;
  private runningSingleTicket?: string;

  private queueApproval?: {
    plan: GenerationQueuePlan;
    reservation: Reservation;
    expires: number;
  };
  private controller?: AbortController;

  invalidate() {
    this.prepared = undefined;
    this.queueApproval = undefined;
  }

  forgetQueue() {
    this.queueApproval = undefined;
  }

  offerSingle(prepared: Prepared) {
    this.invalidate();
    this.prepared = prepared;
    return { ...prepared.plan };
  }

  offerQueue(reservation: Reservation, retry?: GenerationQueuePlan['retry'], only?: number): GenerationQueuePlan {
    this.invalidate();
    const items = reservation.state.items.filter(
      (item,i) => item.status === 'pending' && (only === undefined || i === only),
    );
    if (!items.length) throw new GenerationError('INVALID_INPUT');
    const first = reservation.tasks.find(
      (task) => task.plan.ticket === items[0].id,
    )!.plan;
    const fixedScenes = new Set(
      reservation.tasks
        .filter(
          (task) => !task.candidate && task.sourceDraft.seedMode === 'fixed',
        )
        .map((task) => task.input.sceneId),
    );
    const pendingFixed = items
      .filter((item) => fixedScenes.has(item.sceneId))
      .map((item) => item.sceneId);
    const plan: GenerationQueuePlan = {
      ...(retry && {retry}),
      ...(new Set(pendingFixed).size < pendingFixed.length
        ? { repeatsFixedSeed: true as const }
        : {}),
      ticket: randomUUID(),
      queueId: reservation.state.id,
      total: items.length,
      intervalSeconds: reservation.state.intervalSeconds,
      items: structuredClone(items),
      model: first.model,
      width: first.width,
      height: first.height,
      steps: first.steps,
      scale: first.scale,
      settings: [
        ...new Map(
          items.map((item) => [JSON.stringify(item.settings), item.settings!]),
        ).values(),
      ],
    };
    this.queueApproval = {
      plan,
      reservation,
      expires: Date.now() + 5 * 60 * 1000,
    };
    return structuredClone(plan);
  }

  claimSingle(ticket: string, confirmed: boolean) {
    const p = this.prepared;
    if (
      !p ||
      p.plan.ticket !== ticket ||
      confirmed !== true ||
      Date.now() > p.expires
    )
      throw new GenerationError('CONFIRMATION_EXPIRED');
    this.prepared = undefined; // Claim before any await. Never replay after errors/cancel/restart.
    this.runningSingleTicket = ticket;
    this.controller = new AbortController();
    return { prepared: p, controller: this.controller };
  }

  claimQueue(ticket: string, confirmed: boolean) {
    const a = this.queueApproval;
    if (
      !a ||
      a.plan.ticket !== ticket ||
      confirmed !== true ||
      Date.now() > a.expires
    )
      throw new GenerationError('CONFIRMATION_EXPIRED');
    this.queueApproval = undefined;
    this.prepared = undefined; // Claim the whole approval before the first await.
    this.runningQueueTicket = ticket;
    this.controller = new AbortController();
    return { approval: a, controller: this.controller };
  }

  release() {
    this.runningSingleTicket = undefined;
    this.runningQueueTicket = undefined;
    this.controller = undefined;
  }

  cancel(ticket?: string, queue?: Reservation) {
    // Only app shutdown can stop without a ticket. A resumed queue gets a fresh approval.
    const queueTicket = this.runningQueueTicket ?? this.queueApproval?.plan.ticket;
    const singleTicket = this.runningSingleTicket ?? this.prepared?.plan.ticket;
    if (ticket !== undefined && (this.controller?.signal.aborted ||
        (ticket !== singleTicket && ticket !== queueTicket)))
      throw new GenerationError('CONFIRMATION_EXPIRED');
    this.prepared = undefined;
    this.queueApproval = undefined;
    if (queue && (queue.state.running || (ticket !== undefined && ticket === queueTicket)))
      queue.state.stopped = true;
    this.controller?.abort();
  }
}
