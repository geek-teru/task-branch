import React from "react";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import App from "./App";
import { TooltipLayer } from "./components/ui/Tooltip";
import "./index.css";
// Starts following the OS theme / other tabs; index.html already set data-theme.
import "./lib/theme";

// App keeps its own <Routes>. The data router is only for useBlocker (unsaved changes in a document).
const router = createBrowserRouter([{ path: "*", element: <App /> }]);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
    <TooltipLayer />
  </React.StrictMode>
);
