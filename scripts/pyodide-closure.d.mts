export interface PyodideLockPackage {
  file_name: string;
  sha256?: string;
  depends?: string[];
  [key: string]: unknown;
}

export interface PyodideLock {
  packages: Record<string, PyodideLockPackage>;
  [key: string]: unknown;
}

export interface WheelEntry {
  name: string;
  fileName: string;
  sha256: string;
}

export interface WheelInspection {
  entries: WheelEntry[];
  missing: string[];
  bad: string[];
}

export declare const DEFAULT_ROOTS: string[];

export declare function sha256Hex(bytes: Uint8Array): string;

export declare function resolveClosure(
  lock: PyodideLock,
  roots?: string[],
): WheelEntry[];

export declare function inspectWheels(
  lock: PyodideLock,
  roots: string[] | undefined,
  wheelsDir: string,
): Promise<WheelInspection>;
