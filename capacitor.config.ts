import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.urielshd.lecturenotes',
  appName: 'מחברת הרצאות',
  webDir: 'dist',
  android: {
    // מאפשר לקוד ה-JS לגשת לקבצי ההקלטה שהשירות הנייטיבי שומר
    allowMixedContent: false,
  },
};

export default config;
