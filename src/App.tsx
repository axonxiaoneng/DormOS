import { useEffect } from 'react';
import { AeroBackdrop } from './components/AeroBackdrop';
import { Navigation } from './components/Navigation';
import { TopBar } from './components/TopBar';
import { CameraProvider } from './core/cameraContext';
import { RenderModeProvider } from './core/renderModeContext';
import { DormOSProvider, useDormOSCore } from './core/store';
import { AutomationPage } from './pages/AutomationPage';
import { CarPage } from './pages/CarPage';
import { ControlCenterPage } from './pages/ControlCenterPage';
import { EnvironmentPage } from './pages/EnvironmentPage';
import { HomePage } from './pages/HomePage';

function DormOSShell() {
  const { activePage } = useDormOSCore();
  const isHomeActive = activePage === 'home';

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo(0, 0);
    }
  }, [activePage]);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    document.documentElement.classList.toggle('home-touch-lock', isHomeActive);
    document.body.classList.toggle('home-touch-lock', isHomeActive);
    return () => {
      document.documentElement.classList.remove('home-touch-lock');
      document.body.classList.remove('home-touch-lock');
    };
  }, [isHomeActive]);

  return (
    <>
      <AeroBackdrop />
      <div className={`app-shell${isHomeActive ? ' is-home-locked' : ''}`}>
        <div className="app-layout">
          <Navigation />
          <main className="main-content">
            {!isHomeActive && <TopBar />}
            <div
              className={`home-keepalive-host${
                isHomeActive ? ' is-active' : ' is-hidden'
              }`}
              aria-hidden={!isHomeActive}
            >
              <HomePage isHomeActive={isHomeActive} />
            </div>
            {activePage === 'control' && <ControlCenterPage />}
            {activePage === 'car' && <CarPage />}
            {activePage === 'automation' && <AutomationPage />}
            {activePage === 'environment' && <EnvironmentPage />}
          </main>
        </div>
      </div>
    </>
  );
}

export default function App() {
  return (
    <DormOSProvider>
      <RenderModeProvider>
        <CameraProvider>
          <DormOSShell />
        </CameraProvider>
      </RenderModeProvider>
    </DormOSProvider>
  );
}
