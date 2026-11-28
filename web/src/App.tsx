import { Route, Routes } from 'react-router';
import { Home } from './pages/Home';
import { LifePage } from './pages/LifePage';
import { NotFound } from './pages/NotFound';
import { QrRedirect } from './pages/QrRedirect';

// Every page on the site.
//   /             home and search
//   /m/:slug      a life page, e.g. /m/maria-lopez-1948
//   /q/:code      where the QR code on the headstone leads
export function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/m/:slug" element={<LifePage />} />
      <Route path="/q/:code" element={<QrRedirect />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}