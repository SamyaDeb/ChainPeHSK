import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./App";

document.documentElement.dataset.theme = "light"; // light only for Dec 3 (docs/internal-pages/PLAN.md §2.6)
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
