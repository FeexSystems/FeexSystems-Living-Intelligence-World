/**
 * Firecracker MicroVM client — Phase 3 sandboxing primitive.
 *
 * Typed wrapper over the Firecracker REST API (HTTP over a Unix socket).
 * Each microVM is ephemeral: fresh rootfs, no host network except the
 * allowlisted egress proxy, <125ms-class boot, hard teardown on exit.
 *
 * Transport is injectable so unit tests never touch a real socket; the
 * default transport uses `http.request` with `socketPath` (POSIX only).
 *
 * Firecracker API reference: https://github.com/firecracker-microvm/firecracker/blob/main/docs/api_requests/actions.md
 */

import http from "node:http";

// ── Types ────────────────────────────────────────────────────────────────────

export interface FCTransportResponse {
  status: number;
  body: string;
}

/** (method, path, jsonBody?) → response. Injectable for tests. */
export type FCTransport = (
  method: string,
  path: string,
  body?: unknown
) => Promise<FCTransportResponse>;

export interface BootSourceConfig {
  kernelImagePath: string;
  bootArgs?: string;
}

export interface DriveConfig {
  driveId: string;
  pathOnHost: string;
  isRootDevice?: boolean;
  isReadOnly?: boolean;
}

export interface MachineConfig {
  vcpuCount: number;
  memSizeMib: number;
}

export interface NetworkInterfaceConfig {
  ifaceId: string;
  hostDevName: string; // tap device, e.g. "tap0"
  guestMac?: string;
}

export interface VsockConfig {
  guestCid: number;
  udsPath: string;
}

export type FCActionType = "InstanceStart" | "SendCtrlAltDel" | "FlushMetrics";

// ── Default transport (Unix socket HTTP) ─────────────────────────────────────

/**
 * Default Firecracker API transport. Firecracker exposes its API as HTTP/1.1
 * over a Unix domain socket — there is no TCP listener, which is itself an
 * isolation property (only local processes holding the socket path can talk
 * to the VMM).
 */
export function createUnixSocketTransport(apiSocketPath: string): FCTransport {
  return (method, path, body) =>
    new Promise<FCTransportResponse>((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request(
        {
          socketPath: apiSocketPath,
          method,
          path,
          headers: {
            "Content-Type": "application/json",
            ...(payload ? { "Content-Length": Buffer.byteLength(payload) } : {}),
          },
          timeout: 10_000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c) => chunks.push(c as Buffer));
          res.on("end", () =>
            resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") })
          );
        }
      );
      req.on("timeout", () => req.destroy(new Error("Firecracker API timeout")));
      req.on("error", reject);
      if (payload) req.write(payload);
      req.end();
    });
}

// ── Client ───────────────────────────────────────────────────────────────────

export class FirecrackerClient {
  constructor(
    apiSocketPath: string,
    private readonly transport: FCTransport = createUnixSocketTransport(apiSocketPath)
  ) {}

  /** Low-level request; throws on transport failure, returns status+body. */
  async request(method: string, path: string, body?: unknown): Promise<FCTransportResponse> {
    return this.transport(method, path, body);
  }

  /** Liveness probe: any HTTP response (even 4xx) proves the API socket is alive. */
  async ping(): Promise<boolean> {
    try {
      const res = await this.transport("GET", "/");
      return res.status > 0;
    } catch {
      return false;
    }
  }

  async setBootSource(cfg: BootSourceConfig): Promise<void> {
    await this.expect2xx("PUT", "/boot-source", {
      kernel_image_path: cfg.kernelImagePath,
      ...(cfg.bootArgs ? { boot_args: cfg.bootArgs } : {}),
    });
  }

  async addDrive(cfg: DriveConfig): Promise<void> {
    await this.expect2xx("PUT", `/drives/${cfg.driveId}`, {
      drive_id: cfg.driveId,
      path_on_host: cfg.pathOnHost,
      is_root_device: cfg.isRootDevice ?? false,
      is_read_only: cfg.isReadOnly ?? true,
    });
  }

  async setMachineConfig(cfg: MachineConfig): Promise<void> {
    await this.expect2xx("PUT", "/machine-config", {
      vcpu_count: cfg.vcpuCount,
      mem_size_mib: cfg.memSizeMib,
    });
  }

  async addNetworkInterface(cfg: NetworkInterfaceConfig): Promise<void> {
    await this.expect2xx("PUT", `/network-interfaces/${cfg.ifaceId}`, {
      iface_id: cfg.ifaceId,
      host_dev_name: cfg.hostDevName,
      ...(cfg.guestMac ? { guest_mac: cfg.guestMac } : {}),
    });
  }

  async addVsock(cfg: VsockConfig): Promise<void> {
    await this.expect2xx("PUT", "/vsock", {
      guest_cid: cfg.guestCid,
      uds_path: cfg.udsPath,
    });
  }

  async start(): Promise<void> {
    await this.expect2xx("PUT", "/actions", { action_type: "InstanceStart" });
  }

  async pause(): Promise<void> {
    await this.expect2xx("PATCH", "/vm", { state: "Paused" });
  }

  async resume(): Promise<void> {
    await this.expect2xx("PATCH", "/vm", { state: "Resumed" });
  }

  async sendCtrlAltDel(): Promise<void> {
    await this.expect2xx("PUT", "/actions", { action_type: "SendCtrlAltDel" });
  }

  async createSnapshot(opts: {
    snapshotType: "Full" | "Diff";
    snapshotPath: string;
    memFilePath: string;
  }): Promise<void> {
    await this.expect2xx("PUT", "/snapshot/create", {
      snapshot_type: opts.snapshotType,
      snapshot_path: opts.snapshotPath,
      mem_file_path: opts.memFilePath,
    });
  }

  /** Best-effort graceful shutdown; hard kill is the caller's job. */
  async shutdown(): Promise<void> {
    try {
      await this.sendCtrlAltDel();
    } catch {
      /* VM may already be gone */
    }
  }

  private async expect2xx(method: string, path: string, body?: unknown): Promise<FCTransportResponse> {
    const res = await this.transport(method, path, body);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Firecracker ${method} ${path} → HTTP ${res.status}: ${res.body.slice(0, 300)}`);
    }
    return res;
  }
}
