/**
 * Smart Haptic Feedback via Browser Vibration API.
 * Gracefully detects unsupported devices/browsers (e.g. desktop or iOS Safari).
 */

export type HapticPatternName = 'left_pulse' | 'center_pulse' | 'right_pulse' | 'high_alert' | 'confirm' | 'none';

const PATTERNS: Record<Exclude<HapticPatternName, 'none'>, number[]> = {
  left_pulse: [90, 70, 90],
  center_pulse: [220],
  right_pulse: [60, 50, 60, 50, 140],
  high_alert: [250, 80, 250, 80, 250],
  confirm: [60, 40, 120],
};

export function isVibrationSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

export function triggerHaptic(pattern: HapticPatternName): boolean {
  if (pattern === 'none' || !isVibrationSupported()) return false;
  try {
    return navigator.vibrate(PATTERNS[pattern]);
  } catch {
    return false;
  }
}

export function stopHaptic(): void {
  if (!isVibrationSupported()) return;
  try {
    navigator.vibrate(0);
  } catch {
    // ignore
  }
}

export function describeHapticPattern(pattern: HapticPatternName): string {
  switch (pattern) {
    case 'left_pulse':
      return 'Double short pulse (Left)';
    case 'center_pulse':
      return 'Single strong pulse (Center)';
    case 'right_pulse':
      return 'Triple ascending pulse (Right)';
    case 'high_alert':
      return 'Urgent triple burst';
    case 'confirm':
      return 'Short confirmation tap';
    default:
      return 'None';
  }
}
