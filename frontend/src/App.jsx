import { Routes, Route } from 'react-router-dom';
import Landing from './pages/Landing';
import Login from './pages/Login';
import Signup from './pages/Signup';
import ForgotPassword from './pages/ForgotPassword';
import Today from './pages/Today';
import Focus from './pages/Focus';
import Garden from './pages/Garden';
import GardenPlant from './pages/GardenPlant';
import RequireAuth from './components/RequireAuth';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/signup" element={<Signup />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/today" element={<RequireAuth><Today /></RequireAuth>} />
      <Route path="/focus/:id" element={<RequireAuth><Focus /></RequireAuth>} />
      <Route path="/garden" element={<RequireAuth><Garden /></RequireAuth>} />
      <Route path="/garden/:plantKey" element={<RequireAuth><GardenPlant /></RequireAuth>} />
    </Routes>
  );
}
