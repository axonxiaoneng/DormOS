import { AeroBackdrop } from './components/AeroBackdrop';
import { Navigation } from './components/Navigation';
import { TopBar } from './components/TopBar';
import { CameraProvider } from './core/cameraContext';
import { DormOSProvider, useDormOSCore } from './core/store';
import { AutomationPage } from './pages/AutomationPage';
import { CarPage } from './pages/CarPage';
import { ControlCenterPage } from './pages/ControlCenterPage';
import { EnvironmentPage } from './pages/EnvironmentPage';
import { HomePage } from './pages/HomePage';

function DormOSShell() {
  const { activePage } = useDormOSCore();

  return (
    <>
      <AeroBackdrop />
      <div className={`app-shell${activePage === 'home' ? ' is-home-locked' : ''}`}>
        <div className="app-layout">
          <Navigation />
          <main className="main-content" aria-live="polite">
            {activePage !== 'home' && <TopBar />}
            {activePage === 'home' && <HomePage />}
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
      <CameraProvider>
        <DormOSShell />
      </CameraProvider>
    </DormOSProvider>
  );
}
