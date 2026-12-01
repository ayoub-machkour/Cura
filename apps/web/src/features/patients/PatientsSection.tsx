import { Route, Routes } from 'react-router';
import { PatientDetailPage } from './PatientDetailPage';
import { PatientListPage } from './PatientListPage';

export function PatientsSection() {
  return (
    <Routes>
      <Route index element={<PatientListPage />} />
      <Route path=":id" element={<PatientDetailPage />} />
    </Routes>
  );
}
