import { Component, type ReactNode } from "react";

/**
 * LabSubsystemErrorBoundary — isolate one lab ambience/effects subsystem
 * from the character-level error boundary. A failed patrol, atmosphere, or
 * zone-ambience layer degrades to nothing instead of surfacing as
 * "CHARACTER UNAVAILABLE".
 */
interface LabSubsystemErrorBoundaryProps {
  label: string;
  children: ReactNode;
  fallback?: ReactNode;
}

interface LabSubsystemErrorBoundaryState {
  failed: boolean;
}

export class LabSubsystemErrorBoundary extends Component<
  LabSubsystemErrorBoundaryProps,
  LabSubsystemErrorBoundaryState
> {
  state: LabSubsystemErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): LabSubsystemErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(`[LabSubsystemErrorBoundary] ${this.props.label} failed`, error);
  }

  render() {
    if (this.state.failed) return this.props.fallback ?? null;
    return this.props.children;
  }
}
