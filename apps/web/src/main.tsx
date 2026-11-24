import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./App";

const saved = localStorage.getItem("chainpe-theme");
document.documentElement.dataset.theme = saved ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
