import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOverallQueuePercent,
  computeRemainingAutopilotClips,
  computeThroughputStats,
  formatBytesFa,
  formatEtaFa,
  formatSpeedFa,
  runSequentialQueue,
} from './autopilotQueue';

test('runSequentialQueue executes strictly one-by-one in FIFO order (concurrency = 1)', async () => {
  const events: string[] = [];
  let active = 0;
  let maxConcurrent = 0;

  const tasks = [
    { id: 't1', label: 'کلیپ ۱', stage: 'دانلود' },
    { id: 't2', label: 'کلیپ ۲', stage: 'دانلود' },
    { id: 't3', label: 'کلیپ ۳', stage: 'کادربندی' },
  ];

  const snapshots: number[] = [];
  const res = await runSequentialQueue(
    tasks,
    async (task) => {
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      events.push(`start:${task.id}`);
      await new Promise((r) => setTimeout(r, task.id === 't1' ? 35 : 15));
      events.push(`end:${task.id}`);
      active -= 1;
      return `ok:${task.id}`;
    },
    {
      retries: 0,
      onStateChange: (items) => {
        snapshots.push(computeOverallQueuePercent(items));
      },
    }
  );

  assert.equal(maxConcurrent, 1);
  assert.deepEqual(events, [
    'start:t1',
    'end:t1',
    'start:t2',
    'end:t2',
    'start:t3',
    'end:t3',
  ]);
  assert.equal(res.cancelled, false);
  assert.equal(res.results.length, 3);
  assert.ok(res.results.every((r) => r.ok));
  assert.equal(snapshots[snapshots.length - 1], 100);
});

test('runSequentialQueue retries transient error and succeeds on second attempt', async () => {
  let calls = 0;
  const res = await runSequentialQueue(
    [{ id: 'r1', label: 'درخواست ۱', stage: 'تحلیل' }],
    async () => {
      calls += 1;
      if (calls === 1) throw new Error('temporary network drop');
      return 'recovered';
    },
    { retries: 1, retryDelayMs: 10 }
  );

  assert.equal(calls, 2);
  assert.equal(res.items[0].status, 'done');
  assert.equal(res.items[0].attempts, 2);
  assert.equal(res.results[0].value, 'recovered');
});

test('runSequentialQueue supports abort cancellation and marks pending tasks cancelled', async () => {
  const controller = new AbortController();
  const res = await runSequentialQueue(
    [
      { id: 'c1', label: 'مرحله ۱', stage: 'دانلود' },
      { id: 'c2', label: 'مرحله ۲', stage: 'زیرنویس' },
    ],
    async (task, ctx) => {
      if (task.id === 'c1') {
        await new Promise((_resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('should have aborted')), 200);
          ctx.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(new Error('aborted'));
            },
            { once: true }
          );
          if (ctx.signal.aborted) {
            clearTimeout(timer);
            reject(new Error('aborted'));
          } else {
            setTimeout(() => controller.abort(), 10);
          }
        });
      }
      return 'never';
    },
    { signal: controller.signal, retries: 0 }
  );

  assert.equal(res.cancelled, true);
  assert.equal(res.items[0].status, 'cancelled');
  assert.equal(res.items[1].status, 'cancelled');
});

test('runSequentialQueue enforces per-item timeout cleanly', async () => {
  const res = await runSequentialQueue(
    [{ id: 'to1', label: 'کند', stage: 'دانلود' }],
    async (_task, ctx) => {
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, 400);
        ctx.signal.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new Error('timeout'));
        });
      });
      return 'late';
    },
    { timeoutMs: 40, retries: 0 }
  );

  assert.equal(res.items[0].status, 'error');
  assert.ok(res.items[0].error?.includes('زمان انتظار'));
});

test('computeThroughputStats computes real speed, percent, and ETA without faking unknown values', () => {
  // 2 MB over 2 seconds = 1 MB/s, 10 MB total => 20%, ETA 8s
  const known = computeThroughputStats({
    samples: [
      { timeMs: 1000, bytes: 0 },
      { timeMs: 3000, bytes: 2 * 1024 * 1024 },
    ],
    receivedBytes: 2 * 1024 * 1024,
    totalBytes: 10 * 1024 * 1024,
    startedAtMs: 1000,
    nowMs: 3000,
  });
  assert.equal(known.percent, 20);
  assert.equal(known.speedBps, 1024 * 1024);
  assert.equal(known.etaSec, 8);

  // Unknown totalBytes => percent and etaSec MUST stay null
  const unknownTotal = computeThroughputStats({
    samples: [
      { timeMs: 0, bytes: 0 },
      { timeMs: 1000, bytes: 512 * 1024 },
    ],
    receivedBytes: 512 * 1024,
    totalBytes: null,
    startedAtMs: 0,
    nowMs: 1000,
  });
  assert.equal(unknownTotal.percent, null);
  assert.equal(unknownTotal.etaSec, null);
  assert.equal(unknownTotal.speedBps, 512 * 1024);
});

test('Persian byte, speed, and ETA formatters handle edge cases honestly', () => {
  assert.equal(formatBytesFa(1536), '1.5 KB');
  assert.equal(formatBytesFa(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatSpeedFa(0), 'در حال محاسبه...');
  assert.equal(formatSpeedFa(512 * 1024), '512 KB/s');
  assert.equal(formatSpeedFa(2.4 * 1024 * 1024), '2.40 MB/s');
  assert.equal(formatEtaFa(null), 'در حال محاسبه...');
  assert.equal(formatEtaFa(45), 'حدود 45 ثانیه');
  assert.equal(formatEtaFa(125), 'حدود 2 دقیقه و 5 ثانیه');
});

test('computeRemainingAutopilotClips skips downloaded clips and resumes at first missing clip', () => {
  const clips = [
    { id: 'c1', label: 'clip1' },
    { id: 'c2', label: 'clip2' },
    { id: 'c3', label: 'clip3' },
  ];
  const plan = computeRemainingAutopilotClips(clips, {
    c1: { sourceId: 'src-1' },
  });
  assert.equal(plan.totalClips, 3);
  assert.equal(plan.completedClips.length, 1);
  assert.deepEqual(
    plan.remainingClips.map((c) => c.id),
    ['c2', 'c3']
  );
  assert.equal(plan.resumeFromIndex, 1);

  const nonContiguous = computeRemainingAutopilotClips(clips, {
    c1: { sourceId: 'src-1' },
    c3: { sourceId: 'src-3' },
  });
  assert.deepEqual(
    nonContiguous.remainingClips.map((c) => c.id),
    ['c2']
  );
  assert.equal(nonContiguous.resumeFromIndex, 1);
});

