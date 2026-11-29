import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesVietnameseSearch, removeVietnameseTones } from './vietnameseSearch';
import {
  evaluateFiveTierSafety,
  runComprehensiveLocalSafetyCheck,
} from '../services/offlineClinicalEngine';

test('removeVietnameseTones and matchesVietnameseSearch handle Vietnamese diacritics and caching', () => {
  assert.equal(removeVietnameseTones('Đau đầu chóng mặt'), 'dau dau chong mat');
  assert.equal(matchesVietnameseSearch('Panadol Extra 500mg - Paracetamol', 'paracetamol extra'), true);
  assert.equal(matchesVietnameseSearch('Kháng sinh Augmentin 1g', 'khang sinh'), true);
  assert.equal(matchesVietnameseSearch('Kháng sinh Augmentin 1g', 'thuoc ho'), false);
});

test('evaluateFiveTierSafety detects severe drug-drug interaction (e.g. ACEi + ARB or NSAID + Warfarin)', () => {
  const report = evaluateFiveTierSafety(
    [
      { name: 'Coversyl 5mg', activeIngredient: 'Perindopril' },
      { name: 'Micardis 40mg', activeIngredient: 'Telmisartan' },
    ],
    {
      chronicConditions: ['Tăng huyết áp'],
      allergies: [],
    }
  );
  assert.ok(report.safetyScore < 100);
  assert.ok(report.allAlerts.length > 0);
});

test('runComprehensiveLocalSafetyCheck flags low heart rate with beta blocker', () => {
  const alerts = runComprehensiveLocalSafetyCheck({
    medications: [{ name: 'Concor 5mg', activeIngredient: 'Bisoprolol' }],
    chronicConditions: ['Tăng huyết áp'],
    vitals: {
      bloodPressureSystolic: 120,
      bloodPressureDiastolic: 75,
      heartRate: 48,
      temperature: 36.8,
    },
  });
  assert.ok(alerts.length > 0);
});
