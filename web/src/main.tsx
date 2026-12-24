import "@fontsource-variable/mona-sans/wdth.css";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles/base.css";
import "./styles/seam.css";
import "./styles/home.css";
import "./styles/convert.css";
import "./styles/ledger.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");
createRoot(root).render(<App />);
