import React from 'react';
import { AuthModal } from './components/AuthModal.tsx';
import { CommandPalette } from './components/CommandPalette.tsx';
import { DragDockWorkspace } from './components/DragDockWorkspace.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { Shell } from './components/Shell.tsx';
import { TradingProvider, useTrading } from './context/TradingContext.tsx';
import { AtheerAiView } from './views/AtheerAiView.tsx';
import {
  CalendarNewsView,
  RiskCenterView,
  SignalsCenterView,
  StrategiesView,
  StrategyResearchView,
} from './views/IntelligenceViews.tsx';
import {
  ApiCredentialsView,
  BrokerConnectionsView,
  EnvironmentSelectorView,
  IncidentsAndAuditView,
  NotificationsView,
  SystemHealthOperationsView,
} from './views/OperationsViews.tsx';
import { PlatformManualView } from './views/PlatformManualView.tsx';
import {
  ApplicationProfileAudioView,
  ClipboardTransferView,
  ConfigHistoryView,
  PositionSizingSettingsView,
  RiskPolicySettingsView,
  TradingAutomationSettingsView,
} from './views/PreferencesViews.tsx';
import {
  OrderEntryView,
  OrdersExecutionView,
  PortfolioView,
  PositionsView,
} from './views/TradingViews.tsx';
import {
  AdvancedChartingView,
  MarketWatchView,
  OverviewView,
  WorkspaceManagerView,
} from './views/WorkspaceViews.tsx';

function WorkstationRouter() {
  const { screen, loading, snapshot } = useTrading();

  if (loading && !snapshot) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <div className="text-center space-y-2">
          <img
            src="/assets/aistudio/Atheer_Trading_Pro_Logo_fdd618b1.png"
            alt="ATHEER Trading Pro"
            referrerPolicy="no-referrer"
            className="w-14 h-14 mx-auto rounded-lg"
          />
          <div className="font-display text-sm font-semibold">Initializing ATHEER Trading Pro...</div>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <AuthModal />
      </div>
    );
  }

  const renderScreen = () => {
    switch (screen) {
      case 'overview':
        return <OverviewView />;
      case 'trading_workspace':
        return <DragDockWorkspace startInEditMode={false} />;
      case 'workspace_editor':
        return <DragDockWorkspace startInEditMode={true} />;
      case 'market_watch':
        return <MarketWatchView />;
      case 'charting':
        return <AdvancedChartingView />;
      case 'workspace_manager':
        return <WorkspaceManagerView />;

      case 'order_entry':
        return <OrderEntryView />;
      case 'orders_execution':
      case 'execution_monitor':
        return <OrdersExecutionView />;
      case 'positions':
        return <PositionsView />;
      case 'portfolio':
        return <PortfolioView />;

      case 'ai_intelligence':
        return <AtheerAiView />;
      case 'strategies':
      case 'settings_strategies':
        return <StrategiesView />;
      case 'strategy_research':
        return <StrategyResearchView />;
      case 'signals_center':
        return <SignalsCenterView />;
      case 'risk_center':
        return <RiskCenterView />;
      case 'calendar_news':
        return <CalendarNewsView />;

      case 'notifications':
        return <NotificationsView />;
      case 'broker_connections':
      case 'settings_accounts':
        return <BrokerConnectionsView />;
      case 'api_credentials':
        return <ApiCredentialsView />;
      case 'environment_selector':
        return <EnvironmentSelectorView />;
      case 'connection_diagnostics':
        return <SystemHealthOperationsView mode="DIAGNOSTICS" />;
      case 'system_health':
        return <SystemHealthOperationsView mode="HEALTH" />;
      case 'data_quality':
        return <SystemHealthOperationsView mode="DATA_QUALITY" />;
      case 'incident_center':
        return <IncidentsAndAuditView mode="INCIDENTS" />;
      case 'audit_security':
        return <IncidentsAndAuditView mode="AUDIT" />;
      case 'active_sessions':
        return <IncidentsAndAuditView mode="SESSIONS" />;
      case 'emergency_controls':
        return <IncidentsAndAuditView mode="EMERGENCY" />;
      case 'backup_recovery':
        return <IncidentsAndAuditView mode="BACKUPS" />;

      case 'settings_risk':
        return <RiskPolicySettingsView />;
      case 'settings_sizing':
        return <PositionSizingSettingsView />;
      case 'settings_trading':
      case 'settings_automation':
      case 'settings_indicators':
      case 'settings_capital':
      case 'settings_leverage':
        return <TradingAutomationSettingsView />;
      case 'settings_application':
      case 'settings_profile':
      case 'audio_alerts':
        return <ApplicationProfileAudioView />;
      case 'config_history':
        return <ConfigHistoryView />;
      case 'settings_clipboard':
        return <ClipboardTransferView />;
      case 'platform_manual':
        return <PlatformManualView />;
      default:
        return <OverviewView />;
    }
  };

  return (
    <>
      <Shell>{renderScreen()}</Shell>
      <CommandPalette />
      <AuthModal />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <TradingProvider>
        <WorkstationRouter />
      </TradingProvider>
    </ErrorBoundary>
  );
}
