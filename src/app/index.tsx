import { WorkbenchLayout } from '@/components/layouts';
import { AppProvider } from './provider';

export function App() {
  return (
    <AppProvider>
      <WorkbenchLayout />
    </AppProvider>
  );
}

export default App;
