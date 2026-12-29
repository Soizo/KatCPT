export interface LicenseNoticesResult {
  text: string;
  missing: string[];
}

export interface PackageLockLike {
  packages?: Record<
    string,
    {
      name?: string;
      version?: string;
      dev?: boolean;
      [key: string]: unknown;
    }
  >;
}

export declare function generateLicenseNotices(options?: {
  rootDir?: string;
  packageLock?: PackageLockLike | string;
  manualLicenseDir?: string;
}): Promise<LicenseNoticesResult>;

export declare function buildNotices(
  rootDir?: string,
): Promise<LicenseNoticesResult>;
