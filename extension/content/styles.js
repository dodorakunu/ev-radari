export const SHADOW_CSS = `
:host {
  all: initial;
  font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif;
  color-scheme: dark;
  --bg: #0b1220;
  --bg-elev: #131c31;
  --bg-card: #17223a;
  --bg-input: #0f172a;
  --border: #243352;
  --border-strong: #33486f;
  --text: #e2e8f0;
  --text-strong: #f8fafc;
  --text-muted: #94a3b8;
  --accent: #10b981;
  --accent-hover: #059669;
  --accent-soft: rgba(16, 185, 129, 0.14);
  --blue: #38bdf8;
  --blue-soft: rgba(56, 189, 248, 0.14);
  --violet: #a78bfa;
  --violet-soft: rgba(167, 139, 250, 0.16);
  --amber: #f59e0b;
  --amber-soft: rgba(245, 158, 11, 0.15);
  --rose: #fb7185;
  --rose-soft: rgba(251, 113, 133, 0.16);
  --shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
}

:host([data-theme="light"]) {
  color-scheme: light;
  --bg: #f8fafc;
  --bg-elev: #ffffff;
  --bg-card: #ffffff;
  --bg-input: #f1f5f9;
  --border: #e2e8f0;
  --border-strong: #cbd5e1;
  --text: #1e293b;
  --text-strong: #0f172a;
  --text-muted: #64748b;
  --accent: #059669;
  --accent-hover: #047857;
  --accent-soft: rgba(5, 150, 105, 0.11);
  --blue: #0284c7;
  --blue-soft: rgba(2, 132, 199, 0.11);
  --violet: #7c3aed;
  --violet-soft: rgba(124, 58, 237, 0.12);
  --amber: #d97706;
  --amber-soft: rgba(217, 119, 6, 0.12);
  --rose: #e11d48;
  --rose-soft: rgba(225, 29, 72, 0.12);
  --shadow: 0 20px 50px rgba(15, 23, 42, 0.22);
}

* {
  box-sizing: border-box;
}

/* Floating trigger pill */
.er-fab {
  position: fixed;
  right: 16px;
  bottom: 24px;
  z-index: 2147483640;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-radius: 999px;
  background: linear-gradient(135deg, #0f172a, #1e293b);
  color: #f8fafc;
  border: 1px solid rgba(16, 185, 129, 0.55);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
  cursor: pointer;
  font-size: 13px;
  font-weight: 700;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
  user-select: none;
}
.er-fab:hover {
  transform: translateY(-2px);
  box-shadow: 0 14px 36px rgba(16, 185, 129, 0.28);
}
.er-fab-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #10b981;
  box-shadow: 0 0 8px #10b981;
}
.er-fab-kbd {
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.1);
  color: #94a3b8;
  font-weight: 600;
}
.er-fab-badge {
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: #ef4444;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

/* Toast Notifications */
.er-toast-stack {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 2147483645;
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 360px;
  pointer-events: none;
}
.er-toast {
  pointer-events: auto;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border-strong);
  border-left: 4px solid var(--accent);
  border-radius: 12px;
  padding: 12px 14px;
  box-shadow: var(--shadow);
  animation: erSlideIn 0.22s ease;
}
.er-toast.warn { border-left-color: var(--amber); }
.er-toast.error { border-left-color: var(--rose); }
.er-toast-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}
.er-toast-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-strong);
}
.er-toast-body {
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.45;
}
.er-toast-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
@keyframes erSlideIn {
  from { opacity: 0; transform: translateX(20px); }
  to { opacity: 1; transform: translateX(0); }
}

/* Drawer Overlay */
.er-drawer {
  position: fixed;
  top: 0;
  right: 0;
  width: 540px;
  max-width: 96vw;
  height: 100vh;
  z-index: 2147483644;
  background: var(--bg);
  color: var(--text);
  border-left: 1px solid var(--border);
  box-shadow: var(--shadow);
  display: flex;
  flex-direction: column;
  transform: translateX(102%);
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}
.er-drawer.open {
  transform: translateX(0);
}

/* Header */
.er-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  background: var(--bg-elev);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.er-brand {
  display: flex;
  align-items: center;
  gap: 10px;
}
.er-logo {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: linear-gradient(135deg, #10b981, #0ea5e9);
  color: #022c22;
  font-weight: 800;
  font-size: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.er-brand-title {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-strong);
  line-height: 1.1;
}
.er-brand-sub {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}
.er-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.er-icon-btn {
  background: var(--bg-card);
  border: 1px solid var(--border);
  color: var(--text);
  border-radius: 8px;
  padding: 6px 9px;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  transition: border-color 0.15s, background 0.15s;
}
.er-icon-btn:hover {
  border-color: var(--accent);
}

/* Tabs */
.er-tabs {
  display: flex;
  gap: 4px;
  padding: 8px 12px 0;
  background: var(--bg-elev);
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
  overflow-x: auto;
}
.er-tab {
  position: relative;
  border: none;
  background: transparent;
  color: var(--text-muted);
  padding: 8px 11px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  border-bottom: 2px solid transparent;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  transition: color 0.15s;
}
.er-tab:hover { color: var(--text-strong); }
.er-tab.active {
  color: var(--accent);
  border-bottom-color: var(--accent);
}
.er-tab-count {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--bg-card);
  color: var(--text-muted);
}
.er-tab-count.alert {
  background: #ef4444;
  color: #fff;
}

/* Body */
.er-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Cards & Boxes */
.er-box {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 12px;
}
.er-box-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-strong);
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* Forms & Inputs */
.er-textarea,
.er-input,
.er-select {
  width: 100%;
  background: var(--bg-input);
  color: var(--text-strong);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 12.5px;
  font-family: inherit;
  outline: none;
  transition: border-color 0.15s;
}
.er-textarea:focus,
.er-input:focus,
.er-select:focus {
  border-color: var(--accent);
}
.er-textarea {
  resize: vertical;
  min-height: 58px;
  line-height: 1.4;
}

.er-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.er-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.er-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.er-grid-4 {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

/* Buttons */
.er-btn {
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text-strong);
  border-radius: 8px;
  padding: 7px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: all 0.15s ease;
  text-decoration: none;
}
.er-btn:hover:not(:disabled) {
  border-color: var(--accent);
}
.er-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.er-btn-primary {
  background: linear-gradient(135deg, #10b981, #059669);
  border-color: transparent;
  color: #022c22;
}
.er-btn-primary:hover:not(:disabled) {
  filter: brightness(1.06);
}
.er-btn-violet {
  background: linear-gradient(135deg, #8b5cf6, #6366f1);
  border-color: transparent;
  color: #fff;
}
.er-btn-danger {
  background: var(--rose-soft);
  border-color: rgba(251, 113, 133, 0.4);
  color: var(--rose);
}
.er-btn-sm {
  padding: 4px 8px;
  font-size: 11px;
  border-radius: 6px;
}

/* Chips & Filter Toggles */
.er-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.er-chip {
  font-size: 11px;
  font-weight: 600;
  padding: 4px 9px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-input);
  color: var(--text-muted);
  cursor: pointer;
  user-select: none;
  transition: all 0.14s;
}
.er-chip:hover {
  border-color: var(--border-strong);
  color: var(--text-strong);
}
.er-chip.active {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--accent);
}
.er-chip.prompt-preset {
  font-weight: 500;
  font-size: 11px;
}

/* Badges */
.er-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}
.er-badge-green { background: var(--accent-soft); color: var(--accent); }
.er-badge-blue { background: var(--blue-soft); color: var(--blue); }
.er-badge-violet { background: var(--violet-soft); color: var(--violet); }
.er-badge-amber { background: var(--amber-soft); color: var(--amber); }
.er-badge-rose { background: var(--rose-soft); color: var(--rose); }
.er-badge-muted { background: var(--bg-input); color: var(--text-muted); border: 1px solid var(--border); }

/* Progress Bar */
.er-progress-wrap {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: var(--bg-input);
  overflow: hidden;
  margin-top: 6px;
}
.er-progress-bar {
  height: 100%;
  background: linear-gradient(90deg, #10b981, #38bdf8);
  transition: width 0.25s ease;
}

/* Listing Card */
.er-listing-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.er-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  transition: border-color 0.15s;
}
.er-card:hover {
  border-color: var(--border-strong);
}
.er-card.top-floor {
  border-left: 3px solid var(--rose);
}
.er-card.good-deal {
  border-left: 3px solid var(--accent);
}
.er-card-top {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}
.er-thumb {
  width: 68px;
  height: 54px;
  border-radius: 8px;
  object-fit: cover;
  background: var(--bg-input);
  flex-shrink: 0;
  border: 1px solid var(--border);
}
.er-card-main {
  flex: 1;
  min-width: 0;
}
.er-card-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-strong);
  text-decoration: none;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.3;
}
.er-card-title:hover {
  color: var(--accent);
}
.er-card-meta {
  font-size: 11.5px;
  color: var(--text-muted);
  margin-top: 3px;
}
.er-price-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.er-price {
  font-size: 15px;
  font-weight: 800;
  color: var(--text-strong);
}
.er-pps {
  font-size: 11.5px;
  color: var(--text-muted);
}
.er-llm-box {
  background: var(--violet-soft);
  border: 1px solid rgba(167, 139, 250, 0.35);
  border-radius: 8px;
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.45;
}
.er-llm-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 4px;
  font-weight: 700;
  color: var(--violet);
}
.er-card-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 4px;
  border-top: 1px solid var(--border);
}

/* KPI Tiles */
.er-kpi {
  background: var(--bg-input);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 9px 10px;
}
.er-kpi-val {
  font-size: 15px;
  font-weight: 800;
  color: var(--text-strong);
}
.er-kpi-lbl {
  font-size: 10.5px;
  color: var(--text-muted);
  margin-top: 2px;
}

/* Bar Chart */
.er-bar-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-bottom: 7px;
}
.er-bar-label {
  display: flex;
  justify-content: space-between;
  font-size: 11.5px;
}
.er-bar-track {
  height: 7px;
  border-radius: 999px;
  background: var(--bg-input);
  overflow: hidden;
}
.er-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #10b981, #0ea5e9);
}

/* Comparison Table */
.er-table-wrap {
  overflow-x: auto;
}
.er-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11.5px;
}
.er-table th,
.er-table td {
  padding: 7px 8px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
}
.er-table th {
  color: var(--text-muted);
  font-weight: 600;
  width: 105px;
}

/* Form Labels & Helpers */
.er-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 8px;
}
.er-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
}
.er-hint {
  font-size: 11px;
  color: var(--text-muted);
  line-height: 1.4;
}
.er-alert {
  padding: 9px 11px;
  border-radius: 9px;
  font-size: 12px;
  line-height: 1.45;
  border: 1px solid var(--border);
}
.er-alert-info { background: var(--blue-soft); border-color: rgba(56, 189, 248, 0.35); color: var(--text-strong); }
.er-alert-warn { background: var(--amber-soft); border-color: rgba(245, 158, 11, 0.4); color: var(--text-strong); }
.er-alert-error { background: var(--rose-soft); border-color: rgba(251, 113, 133, 0.4); color: var(--rose); }
.er-alert-success { background: var(--accent-soft); border-color: rgba(16, 185, 129, 0.4); color: var(--accent); }

.er-empty {
  text-align: center;
  padding: 26px 14px;
  color: var(--text-muted);
  font-size: 12.5px;
  line-height: 1.5;
}
.er-list-ul {
  margin: 4px 0 0 16px;
  padding: 0;
  font-size: 12px;
  line-height: 1.5;
}
.er-switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 0;
  font-size: 12.5px;
}
`;

export const INLINE_PAGE_CSS = `
.er-inline-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 5px;
  font-family: 'Segoe UI', -apple-system, Roboto, sans-serif;
}
.er-ib {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 6px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.3;
  border: 1px solid transparent;
}
.er-ib-green { background: #ecfdf5; color: #047857; border-color: #a7f3d0; }
.er-ib-rose { background: #fff1f2; color: #be123c; border-color: #fecdd3; }
.er-ib-amber { background: #fffbeb; color: #b45309; border-color: #fde68a; }
.er-ib-violet { background: #f5f3ff; color: #6d28d9; border-color: #ddd6fe; }
.er-ib-muted { background: #f1f5f9; color: #475569; border-color: #cbd5e1; cursor: pointer; }
.er-ib-muted:hover { background: #e2e8f0; color: #0f172a; }
`;
