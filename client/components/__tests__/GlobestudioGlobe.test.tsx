import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import { GlobestudioGlobe, DEFAULT_WORLD_COORDS } from '../GlobestudioGlobe';

const capturedProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));

vi.mock('@globestudio/react', () => ({
  Globe: (props: Record<string, unknown>) => {
    capturedProps.current = props;
    return <div data-testid="mock-globe" />;
  },
}));

describe('GlobestudioGlobe', () => {
  beforeEach(() => {
    capturedProps.current = null;
  });

  it('passes only valid GlobeProps and drops ignored top-level props', () => {
    render(
      <GlobestudioGlobe
        look="topographic"
        width={640}
        height={400}
        theme="dark"
        title="Test Globe"
        className="custom-globe"
        style={{ opacity: 0.9 }}
        loading="eager"
        dataArcs
        highlightWorld="feexsystems"
        onWorldClick={vi.fn()}
        showLabels
        worldCoords={DEFAULT_WORLD_COORDS}
      />,
    );

    const props = capturedProps.current!;
    expect(props).not.toBeNull();
    expect(Object.keys(props).sort()).toEqual([
      'className',
      'config',
      'height',
      'loading',
      'look',
      'style',
      'theme',
      'title',
      'width',
    ]);
    expect(props).not.toHaveProperty('dataPoints');
    expect(props).not.toHaveProperty('dataArcs');
    expect(props).not.toHaveProperty('onWorldClick');
    expect(props).not.toHaveProperty('showLabels');
    expect(props).not.toHaveProperty('highlightWorld');
  });

  it('maps DEFAULT_WORLD_COORDS into config.globeSettings.dataPoints with arcs enabled', () => {
    render(<GlobestudioGlobe look="default" worldCoords={DEFAULT_WORLD_COORDS} dataArcs />);

    const parsed = JSON.parse(capturedProps.current!.config as string);
    expect(parsed.globeSettings.dataPoints).toHaveLength(10);
    expect(parsed.globeSettings.dataPoints[0]).toEqual({ lat: 51.5, lng: -0.12, value: 6 });
    expect(parsed.globeSettings.data).toBe(true);
    expect(parsed.globeSettings.dataArcs).toBe(true);
    expect(parsed.globeSettings.dataMarkerColor).toBe('#fafafa');
  });

  it('omits default dotColor for halftone look and includes it for default look', () => {
    render(<GlobestudioGlobe look="halftone" />);
    const halftoneConfig = JSON.parse(capturedProps.current!.config as string);
    expect(halftoneConfig).not.toHaveProperty('dotColor');

    render(<GlobestudioGlobe look="halftone" config={JSON.stringify({ dotColor: '#123456' })} />);
    const halftoneExplicit = JSON.parse(capturedProps.current!.config as string);
    expect(halftoneExplicit.dotColor).toBe('#123456');

    render(<GlobestudioGlobe look="default" />);
    const defaultConfig = JSON.parse(capturedProps.current!.config as string);
    expect(defaultConfig.dotColor).toBe('#8a8a8a');
  });

  it('handles malformed config JSON without throwing', () => {
    expect(() => render(<GlobestudioGlobe config="{bad json" />)).not.toThrow();
    const parsed = JSON.parse(capturedProps.current!.config as string);
    expect(parsed.selection).toBe('world');
    expect(parsed.globeSettings.data).toBe(false);
    expect(parsed.globeSettings.dataArcs).toBe(false);
    expect(parsed.globeSettings.dataPoints).toEqual([]);
  });
});
