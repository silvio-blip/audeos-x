import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Landing } from "../Landing/Landing";
import { Termos } from "../Termos/Termos";
import { Privacidade } from "../Privacidade/Privacidade";
import "../../../tailwind.css";

const InicioLazy = lazy(() =>
  import("./Inicio").then((module) => ({ default: module.Inicio })),
);

function EditorRoute() {
  return (
    <Suspense
      fallback={
        <div
          style={{
            minHeight: "100dvh",
            display: "grid",
            placeItems: "center",
            background: "#f5f5f5",
            color: "#1f1f1f",
            fontFamily: "Karla, system-ui, sans-serif",
            fontSize: "14px",
            fontWeight: 600,
          }}
        >
          A carregar…
        </div>
      }
    >
      <InicioLazy />
    </Suspense>
  );
}

createRoot(document.getElementById("app") as HTMLElement).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/editor" element={<EditorRoute />} />
        <Route path="/auth/callback" element={<EditorRoute />} />
        <Route path="/termos" element={<Termos />} />
        <Route path="/privacidade" element={<Privacidade />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);