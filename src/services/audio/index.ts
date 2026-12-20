import { Capacitor } from '@capacitor/core';
import type { AudioRecorderService } from './AudioRecorderService';
import { NativeAudioRecorder } from './NativeAudioRecorder';
import { WebAudioRecorder } from './WebAudioRecorder';

export * from './AudioRecorderService';

/** בוחר את מימוש ההקלטה המתאים לפלטפורמה: נייטיבי באנדרואיד, MediaRecorder בדפדפן */
export function createRecorder(): AudioRecorderService {
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('BackgroundRecorder')) return new NativeAudioRecorder();
  return new WebAudioRecorder();
}
