export type VitalAlertSeverity = 'critical' | 'warning' | 'normal';

export interface VitalAlert {
  id: string;
  label: string;
  message: string;
  severity: VitalAlertSeverity;
}

export interface VitalSignsInput {
  bpSystolic?: string | number;
  bpDiastolic?: string | number;
  heartRate?: string | number;
  temperature?: string | number;
}

export interface VitalSignsAnalysisResult {
  map: number | null;
  bpCategory: string;
  overallStatus: VitalAlertSeverity;
  alerts: VitalAlert[];
}

function parseNum(val?: string | number): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Phân tích nhanh các chỉ số sinh hiệu lâm sàng (0ms, chuẩn ESC/AHA & Bộ Y Tế)
 * Tính huyết áp trung bình động mạch (MAP) và gắn cờ cảnh báo tức thì.
 */
export function analyzeVitalSigns(input: VitalSignsInput): VitalSignsAnalysisResult {
  const sbp = parseNum(input.bpSystolic);
  const dbp = parseNum(input.bpDiastolic);
  const hr = parseNum(input.heartRate);
  const temp = parseNum(input.temperature);

  const alerts: VitalAlert[] = [];
  let map: number | null = null;
  let bpCategory = 'Chưa đủ chỉ số HA';

  if (sbp !== null && dbp !== null) {
    map = Math.round((sbp + 2 * dbp) / 3);
    if (sbp >= 180 || dbp >= 120) {
      bpCategory = 'Cơn tăng huyết áp cấp cứu';
      alerts.push({
        id: 'bp-crisis',
        label: 'THA CẤP CỨU',
        message: `Huyết áp ${sbp}/${dbp} mmHg (nguy cơ tổn thương cơ quan đích — xử trí khẩn!).`,
        severity: 'critical',
      });
    } else if (sbp >= 160 || dbp >= 100) {
      bpCategory = 'Tăng huyết áp độ 2';
      alerts.push({
        id: 'bp-stage2',
        label: 'THA Độ 2',
        message: `Huyết áp ${sbp}/${dbp} mmHg — cân nhắc tối ưu phác đồ phối hợp thuốc.`,
        severity: 'warning',
      });
    } else if (sbp >= 140 || dbp >= 90) {
      bpCategory = 'Tăng huyết áp độ 1';
      alerts.push({
        id: 'bp-stage1',
        label: 'THA Độ 1',
        message: `Huyết áp ${sbp}/${dbp} mmHg — theo dõi thêm và tư vấn lối sống.`,
        severity: 'warning',
      });
    } else if (sbp < 90 || dbp < 60) {
      bpCategory = 'Tụt huyết áp';
      alerts.push({
        id: 'bp-low',
        label: 'HẠ HUYẾT ÁP',
        message: `Huyết áp thấp ${sbp}/${dbp} mmHg — thận trọng khi kê thuốc giãn mạch / lợi tiểu.`,
        severity: 'critical',
      });
    } else {
      bpCategory = 'Bình thường';
    }
  }

  if (hr !== null) {
    if (hr < 55) {
      alerts.push({
        id: 'hr-brady',
        label: 'Nhịp tim chậm',
        message: `Mạch ${hr} bpm (<55) — thận trọng với chẹn beta (Bisoprolol, Metoprolol).`,
        severity: 'critical',
      });
    } else if (hr > 110) {
      alerts.push({
        id: 'hr-tachy',
        label: 'Nhịp tim nhanh',
        message: `Mạch ${hr} bpm (>110) — kiểm tra sốt, thiếu máu, cường giáp hoặc lo âu.`,
        severity: 'warning',
      });
    }
  }

  if (temp !== null) {
    if (temp >= 38.5) {
      alerts.push({
        id: 'temp-high',
        label: 'Sốt cao',
        message: `Nhiệt độ ${temp}°C — cân nhắc hạ sốt và đánh giá ổ nhiễm khuẩn.`,
        severity: 'critical',
      });
    } else if (temp >= 37.5) {
      alerts.push({
        id: 'temp-mild',
        label: 'Sốt nhẹ',
        message: `Nhiệt độ ${temp}°C — theo dõi diễn tiến thân nhiệt và bù dịch.`,
        severity: 'warning',
      });
    }
  }

  const overallStatus: VitalAlertSeverity = alerts.some((a) => a.severity === 'critical')
    ? 'critical'
    : alerts.some((a) => a.severity === 'warning')
    ? 'warning'
    : 'normal';

  return { map, bpCategory, overallStatus, alerts };
}
