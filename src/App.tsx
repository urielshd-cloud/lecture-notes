import { useEffect, useSyncExternalStore } from 'react';
import { requestPersistentStorage } from './db/db';
import { recoverInterruptedProcessing } from './services/pipeline';
import { recording, recoverInterruptedRecordings } from './services/recordingController';
import { CoursePage } from './pages/CoursePage';
import { Home } from './pages/Home';
import { LecturePage } from './pages/LecturePage';
import { RecordPage } from './pages/RecordPage';
import { SettingsPage } from './pages/SettingsPage';
import { go, Icon, ToastHost, useRoute } from './components/ui';

let booted = false;
async function boot() {
  if (booted) return;
  booted = true;
  await requestPersistentStorage();
  await recording.reattachNative().catch(() => undefined);
  await recoverInterruptedRecordings().catch((e) => console.error(e));
  await recoverInterruptedProcessing().catch((e) => console.error(e));
}

export function App() {
  const route = useRoute();
  useSyncExternalStore((cb) => recording.subscribe(cb), () => recording.lectureId);
  useEffect(() => {
    void boot();
  }, []);

  let page;
  let m: RegExpMatchArray | null;
  if ((m = route.match(/^\/course\/(\d+)/))) page = <CoursePage id={Number(m[1])} />;
  else if ((m = route.match(/^\/lecture\/(\d+)/))) page = <LecturePage id={Number(m[1])} />;
  else if (route.startsWith('/record')) page = <RecordPage />;
  else if (route.startsWith('/settings')) page = <SettingsPage />;
  else page = <Home />;

  return (
    <>
      {page}
      {recording.lectureId != null && !route.startsWith('/record') && (
        <button
          onClick={() => go('/record')}
          className="fixed bottom-4 inset-x-4 z-40 mx-auto max-w-md flex items-center gap-3 rounded-full bg-rec text-white px-5 py-3 shadow-xl font-bold"
          style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
        >
          <span className="w-2.5 h-2.5 rounded-full bg-white animate-pulse" />
          <span className="flex-1 text-right">הקלטה פעילה — חזרה למסך ההקלטה</span>
          {Icon.mic('w-5 h-5')}
        </button>
      )}
      <ToastHost />
    </>
  );
}
