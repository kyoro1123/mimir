// When a part of the page breaks, the window says so, with the error and a
// way back, instead of going blank.

import { Component, type ReactNode } from "react";
import { t } from "./i18n";

export class Crashed extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crashed">
        <p>{t("app.crashed")}</p>
        <code>{error.message}</code>
        <button className="primary" onClick={() => location.reload()}>
          {t("app.reload")}
        </button>
      </div>
    );
  }
}
