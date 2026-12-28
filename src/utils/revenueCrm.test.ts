import test from 'node:test';
import assert from 'node:assert/strict';
import type { CrmLead } from '../shared/types';
import {
  buildSampleAuditPack,
  computeCrmPipelineStats,
  estimateChannelRevenueHeuristic,
  getNextCrmStage,
  isCrmFollowUpOverdue,
} from './revenueCrm';

test('estimateChannelRevenueHeuristic and buildSampleAuditPack generate realistic pricing and markdown report', () => {
  const analysis = estimateChannelRevenueHeuristic({
    channelTitle: 'پادکست کارآفرینی تست',
    handle: '@testbiz',
    targetUrl: 'https://youtube.com/@testbiz',
    recentTitles: ['چرا استارتاپ‌ها شکست می‌خورند', 'راز فروش دلاری', 'مدیریت بحران مالی', 'تست ۴', 'تست ۵', 'تست ۶', 'تست ۷', 'تست ۸'],
  });
  assert.equal(analysis.estimatedMonthlyShorts, 24);
  assert.ok(analysis.suggestedPriceToman.includes('تومان'));
  assert.ok(analysis.suggestedPriceUsd.includes('$'));
  assert.equal(analysis.topHookAngles.length, 3);

  const pack = buildSampleAuditPack(analysis);
  assert.equal(pack.hookIdeas.length, 3);
  assert.ok(pack.markdownReport.includes('پادکست کارآفرینی تست'));
  assert.ok(pack.markdownReport.includes('۲۴ شورتس') || pack.markdownReport.includes('24 شورتس'));
});

test('CRM stage advancement, overdue check, and pipeline stats compute totals cleanly', () => {
  assert.equal(getNextCrmStage('new'), 'sample_sent');
  assert.equal(getNextCrmStage('active_client'), 'archived');
  assert.equal(getNextCrmStage('archived'), 'new');

  assert.equal(isCrmFollowUpOverdue('2026-12-20', 'sample_sent', '2026-12-25'), true);
  assert.equal(isCrmFollowUpOverdue('2026-12-20', 'active_client', '2026-12-25'), false);
  assert.equal(isCrmFollowUpOverdue('2026-12-30', 'negotiating', '2026-12-25'), false);

  const leads: CrmLead[] = [
    {
      id: '1',
      name: 'علی رضایی',
      handleOrUrl: '@alirezaei',
      platform: 'YouTube',
      stage: 'active_client',
      dealValue: 7800000,
      currency: 'TOMAN',
      nextFollowUpDate: '2026-12-20',
      notes: '',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    },
    {
      id: '2',
      name: 'Sara Podcast',
      handleOrUrl: '@sarapod',
      platform: 'Instagram',
      stage: 'negotiating',
      dealValue: 170,
      currency: 'USDT',
      nextFollowUpDate: '2026-12-24',
      notes: '',
      createdAt: '2026-12-10T00:00:00Z',
      updatedAt: '2026-12-10T00:00:00Z',
    },
  ];

  const stats = computeCrmPipelineStats(leads, '2026-12-25');
  assert.equal(stats.totalLeads, 2);
  assert.equal(stats.activeClients, 1);
  assert.equal(stats.negotiatingCount, 1);
  assert.equal(stats.overdueFollowUps, 1);
  assert.equal(stats.monthlyActiveToman, 7800000);
  assert.equal(stats.pipelinePotentialUsdt, 170);
});
