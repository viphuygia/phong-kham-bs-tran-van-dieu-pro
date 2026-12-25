import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVitalSigns } from './vitalSignsAnalysis';

test('analyzeVitalSigns computes MAP and normal status cleanly', () => {
  const res = analyzeVitalSigns({
    bpSystolic: 120,
    bpDiastolic: 80,
    heartRate: 72,
    temperature: 36.8,
  });
  assert.equal(res.map, 93);
  assert.equal(res.bpCategory, 'Bình thường');
  assert.equal(res.overallStatus, 'normal');
  assert.equal(res.alerts.length, 0);
});

test('analyzeVitalSigns flags hypertensive crisis, hypotension, bradycardia, tachycardia, and fevers', () => {
  const crisis = analyzeVitalSigns({ bpSystolic: 190, bpDiastolic: 120 });
  assert.equal(crisis.overallStatus, 'critical');
  assert.ok(crisis.alerts.some((a) => a.id === 'bp-crisis'));

  const stage2 = analyzeVitalSigns({ bpSystolic: 165, bpDiastolic: 95 });
  assert.equal(stage2.overallStatus, 'warning');
  assert.ok(stage2.alerts.some((a) => a.id === 'bp-stage2'));

  const stage1 = analyzeVitalSigns({ bpSystolic: 142, bpDiastolic: 88 });
  assert.equal(stage1.overallStatus, 'warning');
  assert.ok(stage1.alerts.some((a) => a.id === 'bp-stage1'));

  const hypo = analyzeVitalSigns({ bpSystolic: 85, bpDiastolic: 55 });
  assert.equal(hypo.overallStatus, 'critical');
  assert.ok(hypo.alerts.some((a) => a.id === 'bp-low'));

  const hrTemp = analyzeVitalSigns({ heartRate: 50, temperature: 39.0 });
  assert.equal(hrTemp.overallStatus, 'critical');
  assert.ok(hrTemp.alerts.some((a) => a.id === 'hr-brady'));
  assert.ok(hrTemp.alerts.some((a) => a.id === 'temp-high'));

  const mild = analyzeVitalSigns({ heartRate: 118, temperature: 37.8 });
  assert.equal(mild.overallStatus, 'warning');
  assert.ok(mild.alerts.some((a) => a.id === 'hr-tachy'));
  assert.ok(mild.alerts.some((a) => a.id === 'temp-mild'));
});
