import { Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { Dashboard } from "./pages/Dashboard";
import { AmbientSettings } from "./pages/AmbientSettings";
import { LedLayout } from "./pages/LedLayout";
import { ManualControl } from "./pages/ManualControl";
import { Connection } from "./pages/Connection";
import { Diagnostics } from "./pages/Diagnostics";

export default function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/ambient" element={<AmbientSettings />} />
        <Route path="/layout" element={<LedLayout />} />
        <Route path="/manual" element={<ManualControl />} />
        <Route path="/connection" element={<Connection />} />
        <Route path="/diagnostics" element={<Diagnostics />} />
      </Routes>
    </Layout>
  );
}
