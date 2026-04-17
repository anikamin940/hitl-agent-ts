import type { NotifierFn } from '../types.js';

function slackNotifier(webhookUrl: string, channelHint?: string): NotifierFn {
  return async (request, meta) => {
    const text = [
      channelHint ? `Channel: ${channelHint}` : '',
      `*${request.title}*`,
      request.description,
      `Workflow: \`${request.workflowName}\` · ID: \`${request.workflowId}\` · Step: \`${request.stepId}\``,
      `Respond via API: ${meta.resumeHint}`,
    ]
      .filter(Boolean)
      .join('\n\n');
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
  };
}

function webhookNotifier(url: string): NotifierFn {
  return async (request, meta) => {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request, resumeHint: meta.resumeHint }),
    });
  };
}

/** Compose Slack / webhook notifiers from env and optional per-step notify config. */
export function createCompositeNotifier(
  base: NotifierFn | undefined,
  notify?: { slack?: string; email?: string; webhook?: string }
): NotifierFn | undefined {
  const fns: NotifierFn[] = [];
  if (base) fns.push(base);
  if (notify?.slack) {
    const url =
      notify.slack.startsWith('http://') || notify.slack.startsWith('https://')
        ? notify.slack
        : process.env.SLACK_WEBHOOK_URL;
    if (url) {
      const hint =
        notify.slack.startsWith('http://') || notify.slack.startsWith('https://')
          ? undefined
          : notify.slack;
      fns.push(slackNotifier(url, hint));
    } else {
      fns.push(async (request, meta) => {
        console.warn(
          `[hitl] Slack channel "${notify?.slack}" — set SLACK_WEBHOOK_URL or use an https webhook URL. ${request.id} ${meta.resumeHint}`
        );
      });
    }
  }
  if (notify?.webhook) {
    fns.push(webhookNotifier(notify.webhook));
  }
  if (notify?.email) {
    fns.push(async (request, meta) => {
      console.warn(
        `[hitl] Email notifier not implemented; approval pending: ${request.id}. ${meta.resumeHint}`
      );
    });
  }
  if (fns.length === 0) return base;
  return async (request, meta) => {
    for (const fn of fns) {
      await fn(request, meta);
    }
  };
}

export function consoleNotifier(): NotifierFn {
  return async (request, meta) => {
    console.log(
      `[hitl] Approval required: ${request.title}\n${request.description}\n${meta.resumeHint}`
    );
  };
}
