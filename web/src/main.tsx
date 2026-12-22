import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "@fontsource-variable/anek-latin/wdth.css";
import "@fontsource-variable/anek-devanagari/wght.css";
import "./styles.css";

/** Shows a way back instead of a blank page if something unexpected breaks. The chat is saved on the server. */
class SafetyNet extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  override render() {
    if (!this.state.broken) return this.props.children;
    return <p className="notice" role="alert">Something went wrong on this page. Your chat and orders are saved. <button onClick={() => location.reload()}>Reload</button></p>;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SafetyNet>
      <App />
    </SafetyNet>
  </StrictMode>,
);
