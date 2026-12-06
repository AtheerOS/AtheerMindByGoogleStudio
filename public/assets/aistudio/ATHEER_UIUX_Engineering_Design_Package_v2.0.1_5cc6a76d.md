# ATHEER Trading Pro — UI/UX Engineering Design Package

| Field | Value |
|---|---|
| Package ID | ATP-UIUX-001 |
| Version | **2.0.1** |
| Status | **PROPOSED — PROJECT OWNER REVIEW REQUIRED** |
| Product architecture baseline | ATP-ARCH-001 v1.1.0 |
| Responsible design lead | Iskander — Engineering Design Lead |
| Platform | Native macOS · SwiftUI / AppKit |
| Date | 4 December 2026 |

## 1. Executive design statement

This revision extends the existing ATHEER Trading Pro native macOS visual design into a complete trading workstation covering market analysis, broker connectivity, account selection, order lifecycle, risk, strategy research, configuration, security, operational monitoring and administration. It preserves the core dark/navy, gold/teal language from the v1 proposal while using the Project Owner's supplied logo as the primary brand reference.

The package contains **44 functional screen specifications represented by 47 editable SVG artboards**, with PNG previews, three editable logo concepts, app-icon variations, structural wireframes, navigation and lifecycle diagrams, design tokens, Swift reference scaffolds and seven companion engineering specifications plus a revision report.

No brand concept or screen design is approved by this document. The owner review gate remains open and no production UI implementation is authorized.

## 2. Owner-supplied brand reference

The supplied file is preserved at `brand/owner_supplied_logo_reference.png`. The brand board at `brand/logo_concept_exploration_board.png` shows three proposed directions:

1. **Orbital A** — flowing gold/teal A, orbit ring and ascending signal bars; closest to the owner-supplied symbol.
2. **Signal Aperture** — geometric A/aperture and signal bars; best small-size simplification.
3. **Dual Current** — interwoven gold/teal arcs and restrained orbit; more dynamic, less literal.

Each concept has its own editable SVG and PNG under `brand/concepts/`. App-icon variants are in `brand/icons/`. `approvedConcept` remains `null` in `design_tokens.json` pending owner selection.

## 3. Visual direction

**Proposed direction:** near-black deep navy canvas; metallic gold and cyan/teal identity; restrained blue Demo treatment; distinctly separate Live/disarmed/armed status; high-density tables; monospaced financial values; crisp panel borders and restrained geometry. Status semantics remain separate from brand colors.

Dark and Light themes are fully represented in the token set. Mockups include Dashboard, Trading Workspace, Risk Configuration and Application Settings in both themes. The other screens inherit their appearance from semantic tokens rather than needing separate theme-specific layouts.

## 4. Visual gallery and editable screen artboards

- `mockups/svg/` — 47 editable vector artboards.
- `mockups/png/` — corresponding image previews.
- `assets/mockup_contact_sheet_*.jpg` — visual overview of the artboards.

### 4.1 Screen inventory

| Screen ID | Screen | Artboard reference |
|---|---|---|
| ATP-UI-001/002 | Dashboard — Dark / Light | `01_dashboard_dark`, `02_dashboard_light` |
| ATP-UI-003 | Trading Workspace | `03_trading_workspace` |
| ATP-UI-004 | Advanced Charting | `04_advanced_charting` |
| ATP-UI-005 | Market Watch | `05_market_watch` |
| ATP-UI-006 | Instrument Explorer | `06_instrument_explorer` |
| ATP-UI-007 | Order Entry, Risk Preflight & Broker Submission | `07_order_entry` |
| ATP-UI-008 | Open Orders & History | `08_orders_execution` |
| ATP-UI-009 | Positions Management | `09_positions_management` |
| ATP-UI-010 | Portfolio & Account Overview | `10_portfolio_overview` |
| ATP-UI-011 | Strategy Management | `11_strategy_management` |
| ATP-UI-012 | Strategy Research & Backtesting | `12_strategy_research` |
| ATP-UI-013 | Risk Management Center | `13_risk_center` |
| ATP-UI-014 | AI Intelligence & Market Analysis | `14_ai_intelligence` |
| ATP-UI-015 | Economic Calendar & News | `15_calendar_news` |
| ATP-UI-016 | Broker Connections & Accounts | `16_broker_connections` |
| ATP-UI-017 | API Credentials & Permissions | `17_api_credentials_permissions` |
| ATP-UI-018 | Demo / Live Environment Selector | `18_environment_account_selector` |
| ATP-UI-019 | Connection Diagnostics & History | `19_connection_diagnostics_history` |
| ATP-UI-020 | User Profile & Preferences | `20_user_profile_preferences` |
| ATP-UI-021 | Notification Center | `21_notification_center` |
| ATP-UI-022 | Audio Alert Management | `22_audio_alert_management` |
| ATP-UI-023 | Application Settings | `23_application_settings` |
| ATP-UI-024 | Trading Configuration | `24_trading_configuration` |
| ATP-UI-025 | Automated Trading Settings | `25_automated_trading_settings` |
| ATP-UI-026 | Strategy Configuration | `26_strategy_configuration` |
| ATP-UI-027 | Technical Indicator Configuration | `27_indicator_settings` |
| ATP-UI-028 | Risk Policy Configuration | `28_risk_configuration` |
| ATP-UI-029 | Capital Allocation Settings | `29_capital_allocation_settings` |
| ATP-UI-030 | Leverage & Margin Settings | `30_leverage_margin_settings` |
| ATP-UI-031 | Account-Specific Configuration | `31_account_specific_settings` |
| ATP-UI-032 | Configuration Management & History | `32_configuration_management_history` |
| ATP-UI-033 | System Health & Operations | `33_system_health_operations` |
| ATP-UI-034 | Market Data Quality Monitor | `34_data_quality_monitor` |
| ATP-UI-035 | Execution Monitor | `35_execution_monitor` |
| ATP-UI-036 | Error & Incident Center | `36_error_incident_center` |
| ATP-UI-037 | Audit Trail & Security Center | `37_audit_trail_security_center` |
| ATP-UI-038 | Active Sessions & Security | `38_active_sessions_security` |
| ATP-UI-039 | Emergency Controls | `39_emergency_controls` |
| ATP-UI-040 | Backup & Recovery | `40_backup_recovery` |
| ATP-UI-041 | Workspace Manager | `41_workspace_manager` |
| ATP-UI-042 | Workspace Customization — Drag & Dock | `42_workspace_editor` |
| Artboard variant | Trading Workspace — Light | `43_trading_workspace_light` |
| Artboard variant | Risk Configuration — Light | `44_risk_configuration_light` |
| Artboard variant | Application Settings — Light | `45_application_settings_light` |
| ATP-UI-046 | Position Sizing Settings | `46_position_sizing_settings` |
| ATP-UI-047 | Clipboard & Data Transfer | `47_clipboard_data_transfer` |

The original v1 package is retained under the consolidated baseline `history/superseded/` directory and is not an active requirement source. The v2.0.1 SVGs are the active editable screen sources.

## 5. Engineering specifications

| ID | Document | Purpose |
|---|---|---|
| ATP-DS-001 v2.0.1 | `docs/ATP-DS-001_Design_System_Specification_v2.0.1.md` | Brand options, tokens, components, states, typography, geometry and accessibility |
| ATP-UX-001 v2.0.1 | `docs/ATP-UX-001_Native_macOS_User_Experience_Specification_v2.0.1.md` | 44 functional screen contracts, navigation, user journeys, workspace, clipboard, keyboard and safety interactions |
| ATP-UI-ARCH-001 v1.0.1 | `docs/ATP-UI-ARCH-001_Native_UI_Architecture_Specification_v1.0.1.md` | Native scene/window architecture, backend boundaries, Keychain/vault, workspace, notifications and data/command flow |
| ATP-SRS-001 UI Addendum v1.0.1 | `docs/ATP-SRS-001_UI_Requirements_Addendum_v1.0.1.md` | 50 UI requirements and proposed verification tests |
| ATP-CONFIG-001 v1.0.1 | `docs/ATP-CONFIG-001_Configuration_Management_Specification_v1.0.1.md` | Typed scopes, draft/validate/diff/apply/version/rollback lifecycle |
| ATP-RISK-001 v1.0.1 | `docs/ATP-RISK-001_Settings_and_Risk_UI_Contract_v1.0.1.md` | Risk settings authority, limit rules and emergency controls |
| ATP-STRAT-001 v1.0.1 | `docs/ATP-STRAT-001_Strategy_Configuration_UI_Contract_v1.0.1.md` | Strategy/version isolation, indicator settings and compatibility |
| Revision report | `docs/Revision_Report_v2.0.1.md` | Retained/modified/added work and owner decisions |
| Validation report | `docs/Validation_Report_v2.0.1.md` | Static package/asset checks and explicit non-claims |

## 6. Flexible workspace and clipboard model

Workspace customization is a core capability. The owner can add, move, reorder, split, resize, dock, undock, detach, reattach, minimize, maximize, pin/unpin, close and restore widgets; create, rename, duplicate, save and restore multiple layouts; and move widgets between native windows. Workspace persistence stores only display/layout state and must not contain financial settings, risk policy, credentials or live-arm state.

Universal copy/paste supports safe text, prices, table rows (TSV/CSV), structured reports and chart images. Sensitive credentials, tokens and passwords are excluded. Pasting data into an order form can populate a draft but can never submit or authorize a financial command. A separate explicit Submit Order action, after current server-side risk approval and owner confirmation, transmits the command through the ATHEER OMS/Execution Gateway.

## 7. Configuration management

All owner-editable trading/strategy settings flow through ATP-CONFIG-001. The active platform requirement is actual BUY and SELL order submission and management through Capital.com DEMO and LIVE APIs, with the central risk/OMS/Execution Gateway path defined by ATP-EXEC-001. All owner-editable trading/strategy settings flow through ATP-CONFIG-001: typed draft → validation → broker/account/instrument/strategy dependency checks → conflicts and effective-config preview → owner approval/step-up where required → immutable version → controlled apply → runtime read-back → rollback as a new revision. Demo and Live namespaces are disjoint. Child risk scopes cannot relax protected platform/broker constraints. Unconfigured mandatory controls block automation.

The package includes `schemas/configuration_envelope.schema.json` as an illustrative machine-readable envelope. Numeric financial values are not populated as universal defaults.

## 8. Native macOS implementation direction

- SwiftUI for application shell, navigation, most forms and standard screens.
- AppKit for advanced split/dock/float window behavior, large table fallback, rich pasteboard and specialized chart surfaces where profiling justifies it.
- Native scenes/windows/settings; no WebView-based core trading interface.
- `UNUserNotificationCenter` for OS notifications; local audio coordinator for event-to-sound preferences.
- Keychain Services for local secure credential staging; backend secret vault for independent remote execution workers. This requires an architecture ADR before implementation.
- Server is authoritative for broker/account state, instrument eligibility, strategy runtime, risk decisions, execution and reconciliation.

Reference Swift files are in `code/`. They are engineering scaffolds only and are not compiled or integrated code.

## 9. Diagram and source assets

- Editable Mermaid diagrams: `diagrams/*.mmd`.
- Visual SVG/PNG architecture, navigation, configuration lifecycle and emergency-control diagrams: `diagrams/svg/` and `diagrams/png/`.
- Workspace docking wireframe: `wireframes/svg/workspace_docking_wireframe.svg` and PNG preview.
- Design tokens: `design_tokens.json`.
- Configuration envelope: `schemas/configuration_envelope.schema.json`.
- Package manifest: `manifest.json`.
- Figma/Penpot import guide: `Figma_Import_Guide.md`.

## 10. Owner approval gate

The following remain proposed and require explicit owner review:

1. Logo concept selection or request for a hybrid/revision.
2. Final wordmark/tagline, clear-space rules and icon mark.
3. Dark default versus System appearance.
4. Palette and Demo/Live/armed/disarmed semantics.
5. Sidebar labels/order and default workspace composition.
6. Workspace docking behavior, keyboard shortcuts and persistence expectations.
7. Notification/audio criticality and quiet-hours policy.
8. Exact settings permissions and owner step-up workflow.
9. Keychain/backend-vault provisioning topology and app signing identity.
10. Minimum supported macOS version and display-size target.

**Trading-capability contract:** the native Order Entry workflow submits authenticated trade commands into the backend execution pipeline after current risk authorization and owner confirmation. The native client has no direct broker credentials or direct broker-write channel; the server-side OMS/Execution Gateway performs authorized Capital.com broker mutations.

No design is final or approved. Do not begin production SwiftUI/AppKit implementation until the owner has reviewed and explicitly approved the revised visual identity and interaction baseline.

## 11. Verification and limitations

- All screen mockup figures are synthetic design fixtures, not Capital.com prices or real account/trading results.
- SVG/PNG presence and renderability are package-generation checks only.
- No UI runtime, Keychain integration, secret provisioning, notification delivery, workspace persistence, clipboard operation or trading command has been executed.
- Reference Swift code has not been compiled against the audited iMac's Xcode/macOS environment.
- No `.fig` Figma project is included; individual editable SVG sources can be imported into Figma, Penpot, Sketch or Illustrator. The package includes import instructions.
- The supplied logo and three concept directions remain subject to owner's visual approval.

## 12. Mandatory trading capability invariant

This design is for an active algorithmic trading and manual trading platform, not a read-only platform. It MUST support the complete trading lifecycle, including actual BUY and SELL order submission and management through Capital.com DEMO and LIVE trading APIs, subject to centralized risk controls and explicit owner authorization. The native UI submits authenticated trade commands to ATHEER backend services; OMS/Execution Gateway performs the broker mutations. See `../../execution/ATP-EXEC-001_v1.0.0.md` and `../../architecture/ATP-ARCH-001_v1.1.0.md`.
