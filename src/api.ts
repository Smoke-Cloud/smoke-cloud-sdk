import type {
  CurrentUsage,
  FullDistribution,
  InstanceType,
  NCores,
  OrgLogos,
  Phase,
  ProgressInfo,
  NewProject,
  ProjectEntry,
  PublicRunningStatus,
  RunBilling,
  RunEntry,
  RunId,
  RunTimes,
  Snapshot,
  UploadId,
  UserInfo,
  UserStatus,
  Workspace,
  WorkspaceDetails,
  WorkspaceTab,
} from "./coreTypes.ts";
export type {
  CurrentUsage,
  InstanceType,
  NCores,
  Phase,
  PresenceProgressFull,
  ProgressInfo,
  PublicRunningStatus,
  RunBilling,
  RunId,
  Snapshot,
} from "./coreTypes.ts";
export type { AuthProvider } from "./authProviders/mod.ts";
import { coresToInstance } from "./coreTypes.ts";
export type { DataVector, RunData } from "./getS3CSVData.ts";
import type { DataVector, RunData } from "./getS3CSVData.ts";
import type { AuthProvider } from "./authProviders/mod.ts";
import { Run } from "./runs.ts";
import { isJsonApiErrorResponse, type ScApiErrorResponse } from "./utils.ts";
import { Project } from "./projects.ts";
import { Distribution } from "./distributions.ts";
import type { PublicEventRecord, RunEvents } from "./runEvents.ts";
export { isJsonApiErrorResponse, type ScApiErrorResponse } from "./utils.ts";
export { Progress, Run } from "./runs.ts";
export * from "./coreTypes.ts";
export * from "./getS3CSVData.ts";
export * from "./authProviders/mod.ts";

export interface RunFilter {
  /** unix time in milliseconds */
  updatedSince?: number;
  chid?: string;
}

export class ApiClient {
  public api_endpoint: URL = new URL("https://api.smokecloud.io/v5");
  #accountId?: string;
  private initialized: boolean = false;
  private authProvider: AuthProvider | null;
  private initProgress?: Promise<void>;
  constructor(
    authProvider: AuthProvider | null,
    options?: {
      api_endpoint?: string;
    },
  ) {
    this.authProvider = authProvider;
    if (options?.api_endpoint) {
      this.api_endpoint = new URL(options.api_endpoint);
    }
  }

  /** Initialize the API client. */
  public async init() {
    await this.authProvider?.init();
    this.initialized = true;
  }

  private async ensureInit() {
    if (this.initProgress) return await this.initProgress;
    else {
      this.initProgress = this.init();
      await this.initProgress;
    }
  }

  private url(path: string) {
    if (path.length !== 0 && !path.startsWith("/")) {
      path = `/${path}`;
    }
    const url = new URL(`${this.api_endpoint}${path}`);
    return url;
  }

  public async request(path: string, init?: RequestInit): Promise<Response> {
    const token = await this.authProvider?.acquireToken();
    const params = init ? init : {};
    const headers: Headers = new Headers(init?.headers);
    if (init?.method && init.body) {
      headers.append("Content-Type", "application/json");
    }
    headers.append("Access-Control-Request-Headers", "Location");
    if (token) {
      headers.append("Authorization", `Bearer ${token}`);
    }
    params.headers = headers;
    const url = this.url(path);
    const request = new Request(url, params);
    try {
      return await fetch(request, {
        credentials: "include",
        // "mode": "same-origin",
      });
    } catch (e) {
      console.warn(`Failed: apiRequest[${params.method}]: ${url}`);
      throw e;
    }
  }

  private async processError(response: Response): Promise<Error> {
    let errorResponse: ScApiErrorResponse | undefined;
    const errorResponseText: string = await response.text();
    try {
      errorResponse = JSON.parse(errorResponseText);
      if (isJsonApiErrorResponse(errorResponse)) {
        return new Error(errorResponse.errors.at(0)?.code ?? "UnknownError", {
          cause: errorResponse,
        });
      } else {
        return new Error(
          `${response.status}: ${response.statusText}: ${errorResponse}`,
        );
      }
    } catch {
      const errMsg = errorResponse
        ? errorResponse.errors
          ? JSON.stringify(errorResponse.errors)
          : JSON.stringify(errorResponse)
        : errorResponseText;
      return new Error(`${response.status}: ${response.statusText}: ${errMsg}`);
    }
  }

  // Unwrap JSONAPI responses
  private async processResponseJsonApi<T>(response: Response): Promise<T> {
    if (response.ok) {
      // const contentType = response.headers.get("Content-Type")?.toLowerCase();
      // TODO: assert: (contentType === "application/json" || contentType === "application/vnd.api+json") {
      const t = (await response.json()) as { data: T };
      return t.data;
    } else {
      throw await this.processError(response);
    }
  }

  private async processResponseBody(
    response: Response,
  ): Promise<ReadableStream<Uint8Array> | null> {
    if (response.ok) {
      return (await response.body) as ReadableStream<Uint8Array> | null;
    } else {
      throw await this.processError(response);
    }
  }

  private async processResponseText(response: Response): Promise<string> {
    if (response.ok) {
      return await response.text();
    } else {
      throw await this.processError(response);
    }
  }

  // TODO: could we have multiple organizations?
  private async getAccountId(): Promise<string> {
    if (this.#accountId) return this.#accountId;
    const resp = await this.request("/me", { method: "GET" });
    if (resp.ok) {
      const user = await this.processResponseJsonApi(resp);
      if (
        typeof user === "object" &&
        user &&
        "account_id" in user &&
        typeof user.account_id === "string"
      ) {
        this.#accountId = user.account_id;
      } else if (
        typeof user === "object" &&
        user &&
        "org" in user &&
        typeof user.org === "object" &&
        user.org &&
        "account_id" in user.org &&
        typeof user.org.account_id === "string"
      ) {
        this.#accountId = user.org.account_id;
      } else {
        throw new Error("no account id");
      }
      if (!this.#accountId) {
        console.warn(user);
        throw new Error("no account id");
      }
      return this.#accountId;
    } else {
      throw await this.processError(resp);
    }
  }

  /** Get the account id associated with the current user. */
  public async accountId(): Promise<string> {
    return await this.getAccountId();
  }

  /** Iterate through runs with an optional filter. */
  public async runs(
    filter?: RunFilter & { limit?: number },
  ): Promise<RunEntryIter> {
    if (!this.initialized) {
      await this.init();
    }
    return new RunEntryIter(this, { filter });
  }

  /** Iterate through projects with an optional filter. */
  public async projects(
    // filter?: ProjectFilter & { limit?: number },
  ): Promise<ProjectEntryIter> {
    if (!this.initialized) {
      await this.init();
    }
    return new ProjectEntryIter(this);
  }

  /** Iterate through distributions with an optional filter. */
  public async distributions(
    // filter?: DistributionFilter & { limit?: number },
  ): Promise<DistributionsIter> {
    if (!this.initialized) {
      await this.init();
    }
    return new DistributionsIter(this);
  }

  /** Get the single latest run, optionally given a filter. */
  public async latestRun(filter?: RunFilter): Promise<Run | undefined> {
    let latest: Run | undefined;
    for await (const run of await this.runs(filter)) {
      if (
        !latest ||
        (latest.openTime && run.openTime && latest.openTime < run.openTime)
      ) {
        latest = run;
      }
    }
    return latest;
  }

  public async users(): Promise<UserList> {
    const path = `/orgs/myOrg/users`;
    const resp = await this.request(path);
    return await this.processResponseJsonApi(resp);
  }

  /** Get the status of all running simulations. */
  public async status(): Promise<PublicRunningStatus[]> {
    const path = `/orgs/myOrg/running_status`;
    const resp = await this.request(path);
    return await this.processResponseJsonApi(resp);
  }

  /** Get key information about a run. */
  public async run(runId: RunId): Promise<RunEntry> {
    const path = `/runs/${runId}`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  public async setSimulationTitle(chid: string, title: string): Promise<void> {
    const path = `/orgs/myOrg/simulations/${encodeURIComponent(chid)}/title`;
    const resp = await this.request(path, {
      method: "PUT",
      body: title,
    });
    return this.processResponseJsonApi(resp);
  }

  /** The org's workspaces, by name. */
  public async workspaces(): Promise<Workspace[]> {
    const path = `/orgs/myOrg/workspaces`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  /** Create an empty workspace. Names must be 1 to 200 characters. */
  public async createWorkspace(name: string): Promise<Workspace> {
    const path = `/orgs/myOrg/workspaces`;
    const resp = await this.request(path, { method: "POST", body: name });
    return this.processResponseJsonApi(resp);
  }

  /** A workspace, what it includes and excludes, and its simulations. */
  public async workspace(id: string): Promise<WorkspaceDetails> {
    const path = `/orgs/myOrg/workspaces/${encodeURIComponent(id)}`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  /** Rename a workspace. Names must be 1 to 200 characters. */
  public async renameWorkspace(id: string, name: string): Promise<void> {
    const path = `/orgs/myOrg/workspaces/${encodeURIComponent(id)}/name`;
    const resp = await this.request(path, { method: "PUT", body: name });
    return this.processResponseJsonApi(resp);
  }

  /** Delete a workspace. Its simulations aren't affected. */
  public async deleteWorkspace(id: string): Promise<void> {
    const path = `/orgs/myOrg/workspaces/${encodeURIComponent(id)}`;
    const resp = await this.request(path, { method: "DELETE" });
    return this.processResponseJsonApi(resp);
  }

  /** Include every simulation in a project in a workspace, including ones
   * added to the project later, or stop including the project. */
  public async setWorkspaceProject(
    id: string,
    projectNumber: string,
    include: boolean,
  ): Promise<void> {
    const path = `/orgs/myOrg/workspaces/${encodeURIComponent(id)}/projects/${encodeURIComponent(projectNumber)}`;
    const resp = await this.request(path, {
      method: include ? "PUT" : "DELETE",
    });
    return this.processResponseJsonApi(resp);
  }

  /** Include (`"include"`) or exclude (`"exclude"`) a simulation in a
   * workspace explicitly, or remove its explicit entry (`null`), so whether
   * its project is included decides. Including or excluding needs the org to
   * have runs with that CHID. */
  public async setWorkspaceSimulation(
    id: string,
    chid: string,
    entry: "include" | "exclude" | null,
  ): Promise<void> {
    const path = `/orgs/myOrg/workspaces/${encodeURIComponent(id)}/simulations/${encodeURIComponent(chid)}`;
    const resp = await this.request(
      path,
      entry ? { method: "PUT", body: entry } : { method: "DELETE" },
    );
    return this.processResponseJsonApi(resp);
  }

  /** The states which apply to the user, and the messages they haven't
   * dismissed. See `status` for the status of running simulations. */
  public async userStatus(): Promise<UserStatus> {
    const resp = await this.request("/me/status");
    return this.processResponseJsonApi(resp);
  }

  /** Dismiss one of the user's messages, so `userStatus` no longer includes
   * it. Dismissing it again is fine. */
  public async dismissStatusMessage(id: string): Promise<void> {
    const path = `/me/status/messages/${encodeURIComponent(id)}/dismiss`;
    const resp = await this.request(path, { method: "PUT" });
    return this.processResponseJsonApi(resp);
  }

  /** The projects and workspaces the user has open as tabs on the console's
   * simulations page, in order. */
  public async workspaceTabs(): Promise<WorkspaceTab[]> {
    const resp = await this.request("/me/workspace_tabs");
    return tabsFromResponse(await this.processResponseJsonApi(resp));
  }

  /** Replace the user's tabs, in order. Duplicates, and projects and
   * workspaces outside the user's org, are dropped. Returns the tabs as
   * stored. */
  public async setWorkspaceTabs(tabs: WorkspaceTab[]): Promise<WorkspaceTab[]> {
    const resp = await this.request("/me/workspace_tabs", {
      method: "PUT",
      body: JSON.stringify({ tabs }),
    });
    return tabsFromResponse(await this.processResponseJsonApi(resp));
  }

  /** Get how long a simulation either has been running or how long it took to
   * run. */
  public async times(runId: RunId): Promise<RunTimes> {
    const path = `/runs/${runId}/times`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  public async events(runId: RunId): Promise<PublicEventRecord[]> {
    const path = `/runs/${runId}/events`;
    const resp = await this.request(path);
    const r = await this.processResponseJsonApi<RunEvents>(resp);
    return r.events;
  }

  /** Get the current progress of a simulation. */
  public async progress(runId: RunId): Promise<ProgressInfo> {
    const path = `/runs/${runId}/progress`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  public async takeSnapshot(runId: RunId): Promise<UploadId> {
    const path = `/runs/${runId}/uploads`;
    const resp = await this.request(path, { method: "POST" });
    return this.processResponseJsonApi(resp);
  }

  /** Confirm that a simulation has 'closed', i.e., the simulation and any
   * associated cleanup has been completed. This won't return until the it is
   * confirmed that the simulation is closed. */
  public async confirmClosed(runId: RunId): Promise<boolean> {
    let open = true;
    let nErrors = 0;
    while (open) {
      try {
        const run = await this.run(runId);
        open = !run.close_time;
        await new Promise((resolve) => setTimeout(resolve, 20 * 1000));
      } catch (e) {
        nErrors++;
        if (nErrors > 50) {
          throw e;
        }
      }
    }
    return !open;
  }

  /** List the available snapshots associated with a simulation. */
  public async snapshots(runId: RunId): Promise<Snapshot[]> {
    const path = `/runs/${runId}/snapshots/detailed`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  public async projectSpend(projectNumber: string): Promise<[string, number]> {
    const path = `/orgs/myOrg/projects/${projectNumber}/spend`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  public async setProjectTitle(
    projectNumber: string,
    projectName: string,
  ): Promise<void> {
    const path = `/orgs/myOrg/projects/${projectNumber}/title`;
    const resp = await this.request(path, {
      method: "PUT",
      body: projectName,
    });
    return this.processResponseJsonApi(resp);
  }

  public async setProjectProjectBudget(
    projectNumber: string,
    budget: { softLimit: number | null; hardLimit: number | null },
  ): Promise<void> {
    const path = `/orgs/myOrg/projects/${projectNumber}/budget`;
    const resp = await this.request(path, {
      method: "PUT",
      body: JSON.stringify({
        soft_limit: budget.softLimit,
        hard_limit: budget.hardLimit,
      }),
    });
    return this.processResponseJsonApi(resp);
  }

  /** Permanently delete a project. Callers are responsible for only doing
   * this for projects with no runs associated with them. */
  /**
   * Create a project. Its number must be new to the organisation: letters,
   * digits, "-", "_" and ".", up to 32 characters. Budget limits are in minor
   * units (e.g. pence).
   */
  public async createProject(project: NewProject): Promise<Project> {
    const path = `/orgs/myOrg/projects`;
    const resp = await this.request(path, {
      method: "POST",
      body: JSON.stringify({
        number: project.number,
        title: project.title,
        soft_limit: project.softLimit,
        hard_limit: project.hardLimit,
      }),
    });
    return new Project(await this.processResponseJsonApi<ProjectEntry>(resp));
  }

  public async deleteProject(projectNumber: string): Promise<void> {
    const path = `/orgs/myOrg/projects/${projectNumber}`;
    const resp = await this.request(path, { method: "DELETE" });
    return this.processResponseJsonApi(resp);
  }

  public async setProjectDefaultFdsVersion(
    projectNumber: string,
    version: string,
  ): Promise<[string, number]> {
    const path = `/orgs/myOrg/projects/${projectNumber}/default_versions/fds`;
    const resp = await this.request(path, { method: "PUT", body: version });
    return resp.json();
  }

  public async setProjectDefaultCfastVersion(
    projectNumber: string,
    version: string,
  ): Promise<[string, number]> {
    const path = `/orgs/myOrg/projects/${projectNumber}/default_versions/cfast`;
    const resp = await this.request(path, { method: "PUT", body: version });
    return resp.json();
  }

  /** Get hte latest snapshot associated with a simulation. */
  public async latestSnapshot(runId: RunId): Promise<string | undefined> {
    const path = `/runs/${runId}/snapshots/latest/id`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  public async snapshotContents(
    runId: RunId,
    snapshotId: string,
  ): Promise<string[]> {
    const path = `/runs/${runId}/snapshots/${snapshotId}/contents`;
    const resp = await this.request(path);
    const filesObject: { files: string[] } =
      await this.processResponseJsonApi(resp);
    return filesObject.files;
  }

  public async snapshotFile(
    runId: RunId,
    snapshotId: string,
    p: string,
  ): Promise<ReadableStream<Uint8Array> | null> {
    const path = `/runs/${runId}/snapshots/${snapshotId}/contents/${p}`;
    const resp = await this.request(path);
    return this.processResponseBody(resp);
  }

  public async errText(
    runId: RunId,
    location: "storage" | "running",
    opts?: { range?: string },
  ): Promise<string> {
    return (await this._err(runId, location, opts)).text();
  }

  public async err(
    runId: RunId,
    location: "storage" | "running",
    opts?: { range?: string },
  ): Promise<Blob> {
    return (await this._err(runId, location, opts)).blob();
  }
  private async _err(
    runId: RunId,
    location: "storage" | "running",
    opts?: { range?: string },
  ): Promise<Response> {
    return await this._file(runId, location, "err", opts);
  }

  public async inputText(
    runId: RunId,
    location: "storage" | "running",
    opts?: { range?: string },
  ): Promise<string> {
    return (await this._input(runId, location, opts)).text();
  }

  public async input(
    runId: RunId,
    location: "storage" | "running",
    opts?: { range?: string },
  ): Promise<Blob> {
    return (await this._input(runId, location, opts)).blob();
  }
  private async _input(
    runId: RunId,
    location: "storage" | "running",
    opts?: { range?: string },
  ): Promise<Response> {
    return await this._file(runId, location, "input", opts);
  }

  public async outputText(
    runId: RunId,
    location: "storage" | "running",
    opts?: { range?: string },
  ): Promise<string> {
    return (await this._output(runId, location, opts)).text();
  }

  public async output(
    runId: RunId,
    location: "storage" | "running",
    opts?: { range?: string },
  ): Promise<Blob> {
    return (await this._output(runId, location, opts)).blob();
  }
  private async _output(
    runId: RunId,
    location: "storage" | "running",
    opts?: { range?: string },
  ): Promise<Response> {
    return await this._file(runId, location, "out", opts);
  }

  private async _file(
    runId: RunId,
    location: "storage" | "running",
    file: string,
    opts?: { range?: string },
  ): Promise<Response> {
    const path = `/runs/${runId}/${file}?phase=${location}`;
    const headers = new Headers();
    if (opts?.range) {
      headers.set("Range", opts?.range);
    }
    const resp = await this.request(path, {
      headers,
    });
    return resp;
  }

  public async zip(runId: RunId): Promise<ReadableStream<Uint8Array> | null> {
    const path = `/runs/${runId}/zip`;
    const resp = await this.request(path);
    return this.processResponseBody(resp);
  }

  public async memLog(runId: RunId): Promise<DataVector<Date, number> | null> {
    const path = `/runs/${runId}/log/mem`;
    const resp = await this.request(path);
    const vector: DataVector<Date, number> | null =
      await this.processResponseJsonApi(resp);
    if (!vector) return null;
    vector.values = vector.values.map((p) => ({
      x: new Date(p.x),
      y: p.y,
    }));
    return vector;
  }

  public async cpuLog(runId: RunId): Promise<DataVector<Date, number> | null> {
    const path = `/runs/${runId}/log/cpu`;
    const resp = await this.request(path);
    const vector: DataVector<Date, number> | null =
      await this.processResponseJsonApi(resp);
    if (!vector) return null;
    vector.values = vector.values.map((p) => ({
      x: new Date(p.x),
      y: p.y,
    }));
    return vector;
  }

  public async diskLog(runId: RunId): Promise<DataVector<Date, number> | null> {
    const path = `/runs/${runId}/log/disk`;
    const resp = await this.request(path);
    const vector: DataVector<Date, number> | null =
      await this.processResponseJsonApi(resp);
    if (!vector) return null;
    vector.values = vector.values.map((p) => ({
      x: new Date(p.x),
      y: p.y,
    }));
    return vector;
  }

  public async data(
    runId: string,
    location: Phase,
    csvtype: string,
    value: string,
  ): Promise<DataVector<number, number>> {
    const queryParams = new URLSearchParams({
      phase: location,
      csvtype,
      value,
    });
    const path = `/runs/${runId}/data${
      queryParams.size > 0 ? `?${queryParams.toString()}` : ""
    }`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  /**
   * @brief Get the run data of a run.
   *
   * @param runId The id of the run.
   * @param location Optional: The phase of the run. If not specified defaults
   * to the latest phase.
   *
   * @returns The @see {@link RunData} of the run. If the selected phase (or no
   * phase when phase is not specified) is not present but the run exists, null
   * is returned.
   *
   * @throws If there is no such run.
   */
  public async runData(runId: string, location?: Phase): Promise<RunData> {
    let path = `/runs/${runId}/data/run`;
    if (location) {
      path += `?phase=${location}`;
    }
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  public async newRun(
    startParams: SubmitStartParams,
    input: BodyInit,
  ): Promise<RunEntry> {
    if (!startParams.chid || startParams.chid.length === 0) {
      throw new Error("no CHID provided");
    }
    const instanceType =
      typeof startParams.instance_type === "number"
        ? coresToInstance(startParams.instance_type)
        : startParams.instance_type;
    const params: Record<string, string> = {
      chid: startParams.chid,
      fds_version: startParams.fds_version,
      instance_type: instanceType,
    };
    if (startParams.placement) {
      params.placement = startParams.placement;
    }
    if (startParams.project) {
      params.project = startParams.project;
    }
    params.apply_mpi_transform = true.toString();
    const queryParams = new URLSearchParams(params);
    const path = `/orgs/myOrg/runs${
      queryParams.size > 0 ? `?${queryParams.toString()}` : ""
    }`;
    // Post the submission info.
    const resp = await this.request(path, {
      headers: new Headers({
        // TODO: this is not actually used currently
        "Idempotency-Key": crypto.randomUUID(),
        "Content-Type": "application/octet-stream",
      }),
      body: input,
      method: "POST",
    });
    if (!resp.ok && resp.status === 409) {
      // There was a conflict, this means either it failed due to the
      // idempotency key or there is already an open model. Not sure we
      // particularly need to special-case this
      const err = await resp.json();
      throw new Error(err);
    } else {
      return this.processResponseJsonApi(resp);
    }
  }

  public async load(): Promise<CurrentUsage> {
    const path = `/orgs/myOrg/load`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  public async outstanding(accountIdOverride?: string): Promise<RunBilling[]> {
    const accountId = accountIdOverride ?? (await this.getAccountId());
    const path = `/orgs/${accountId}/billing/outstanding`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  public async billingRate(accountIdOverride?: string): Promise<CurrentRates> {
    const accountId = accountIdOverride ?? (await this.getAccountId());
    const path = `/orgs/${accountId}/billing/rate`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  async getInvoices(accountId: string): Promise<PublicInvoiceSimple[]> {
    const path = `/orgs/${accountId}/invoices`;
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  public invoiceLink(
    accountId: string,
    invoiceNumber: string,
    kind: string,
  ): string {
    return this.url(
      `/orgs/${accountId}/invoices/${invoiceNumber}/${kind}`,
    ).toString();
  }

  public manageLink(accountId: string): string {
    return this.url(`/orgs/${accountId}/billing/manage`).toString();
  }

  public async outstandingTotal(): Promise<{
    currency: string;
    total: number;
  }> {
    const path = `/orgs/myOrg/billing/outstanding/total`;
    const resp = await this.request(path);
    const total = (await this.processResponseJsonApi(resp)) as [string, number];
    return { currency: total[0].toUpperCase(), total: total[1] };
  }

  public async couponsTotal(): Promise<{ currency: string; total: number }> {
    const path = `/orgs/myOrg/billing/coupons`;
    const resp = await this.request(path);
    const total = (await this.processResponseJsonApi(resp)) as [string, number];
    return { currency: total[0].toUpperCase(), total: total[1] };
  }

  public async me(): Promise<UserInfo> {
    const path = "/me";
    const resp = await this.request(path);
    return this.processResponseJsonApi(resp);
  }

  public async orgLogos(): Promise<OrgLogos | undefined> {
    const resp = await this.request("/me/logos");
    return this.processResponseJsonApi(resp);
  }

  public follow(runId: string): ReadableStream<Uint8Array> {
    const follower = new Follower(this, runId);
    // Feature test as ReadableStream.from is not currently available on all
    // platforms
    if ("from" in ReadableStream && typeof ReadableStream.from === "function") {
      return ReadableStream.from(follower);
    } else {
      return readableStreamFromAsyncIterator(follower[Symbol.asyncIterator]());
    }
  }

  public async stop(runId: string): Promise<string> {
    const resp = await this.request(`/runs/${runId}/stop`, { method: "PUT" });
    return this.processResponseText(resp);
  }

  public async kill(runId: string): Promise<string> {
    const resp = await this.request(`/runs/${runId}/kill`, { method: "PUT" });
    return this.processResponseText(resp);
  }

  public async deprecate(runId: string): Promise<string> {
    const resp = await this.request(`/runs/${runId}/deprecate`, {
      method: "PUT",
    });
    return this.processResponseText(resp);
  }

  /** Move a run to a different project (by project number). */
  public async setRunProject(
    runId: string,
    projectNumber: string,
  ): Promise<string> {
    const resp = await this.request(`/runs/${runId}/project`, {
      method: "PUT",
      body: projectNumber,
    });
    return this.processResponseText(resp);
  }
}

class Follower implements AsyncIterable<Uint8Array> {
  private closed = false;
  private nRead = 0;
  public client: ApiClient;
  public runId: RunId;
  constructor(client: ApiClient, runId: RunId) {
    this.client = client;
    this.runId = runId;
  }
  async *[Symbol.asyncIterator](): AsyncIterableIterator<Uint8Array> {
    while (!this.closed) {
      // TODO: would be better to get the --follow option working on the server
      await new Promise((resolve) => setTimeout(resolve, 2 * 1000));
      const run = await this.client.run(this.runId);
      this.closed = Boolean(run.close_time);
      // TODO: the server should be able to handle this element of phase
      const phase = closed ? "storage" : "running";
      const s = await this.client.err(this.runId, phase, {
        range: `bytes=${this.nRead}-`,
      });
      if (!s) break;
      if (s.slice(this.nRead).size) {
        yield new Uint8Array(await s.slice(this.nRead).arrayBuffer());
        this.nRead += s.slice(this.nRead).size;
      }
    }
  }
}

export interface PagedResponse<T> {
  data: T[];
  links?: {
    next?: string;
  };
}

// TODO: add support for more filter options
export class RunEntryIter implements AsyncIterable<Run> {
  private nextUrl?: string;
  private client: ApiClient;
  constructor(
    client: ApiClient,
    opts?: {
      accountId?: string;
      filter?: RunFilter & { limit?: number };
    },
  ) {
    this.client = client;
    const params = new URLSearchParams();
    if (opts?.filter?.updatedSince != undefined) {
      params.set("from_time", opts?.filter?.updatedSince.toString());
    }
    if (opts?.filter?.chid) {
      params.set("chid", opts?.filter?.chid);
    }
    if (opts?.filter?.limit != undefined) {
      params.set("limit", opts?.filter?.limit.toString());
    }
    if (params.size > 0) {
      this.nextUrl = `/orgs/${opts?.accountId ?? "myOrg"}/runs?${params.toString()}`;
    } else {
      this.nextUrl = `/orgs/${opts?.accountId ?? "myOrg"}/runs`;
    }
  }
  async *[Symbol.asyncIterator](): AsyncIterableIterator<Run> {
    while (1) {
      if (this.nextUrl) {
        const resp = await this.client.request(this.nextUrl);
        if (resp.ok) {
          const result: PagedResponse<RunEntry> =
            (await resp.json()) as PagedResponse<RunEntry>;
          for (const r of result.data) {
            yield new Run(r);
          }
          if (result.links?.next) {
            this.nextUrl = result.links.next;
          } else {
            break;
          }
        } else {
          const err = await resp.json();
          throw new Error(err);
        }
      }
    }
  }
}

// export interface ProjectFilter {

// }

export class ProjectEntryIter implements AsyncIterable<Project> {
  private nextUrl?: string;
  private client: ApiClient;
  constructor(
    client: ApiClient,
    opts?: {
      accountId: string;
      // filter?: ProjectFilter & { limit?: number },
    },
  ) {
    this.client = client;
    const params = new URLSearchParams();
    // if (filter?.updatedSince != undefined) {
    //   params.set("from_time", filter?.updatedSince.toString());
    // }
    // if (filter?.chid) {
    //   params.set("chid", filter?.chid);
    // }
    // if (filter?.limit != undefined) {
    //   params.set("limit", filter?.limit.toString());
    // }
    if (params.size > 0) {
      this.nextUrl = `/orgs/${opts?.accountId ?? "myOrg"}/project_details?${params.toString()}`;
    } else {
      this.nextUrl = `/orgs/${opts?.accountId ?? "myOrg"}/project_details`;
    }
  }
  async *[Symbol.asyncIterator](): AsyncIterableIterator<Project> {
    while (1) {
      if (this.nextUrl) {
        const resp = await this.client.request(this.nextUrl);
        if (resp.ok) {
          const result: PagedResponse<ProjectEntry> =
            (await resp.json()) as PagedResponse<ProjectEntry>;
          for (const r of result.data) {
            yield new Project(r);
          }
          if (result.links?.next) {
            this.nextUrl = result.links.next;
          } else {
            break;
          }
        } else {
          const err = await resp.json();
          throw new Error(err);
        }
      }
    }
  }
}

// export interface DistributionFilter {
// }

export class DistributionsIter implements AsyncIterable<Distribution> {
  private nextUrl?: string;
  private client: ApiClient;
  private accountId?: string;
  constructor(
    client: ApiClient,
    opts?: {
      accountId: string;
      // filter?: DistributionFilter & { limit?: number },
    },
  ) {
    this.client = client;
    this.accountId = opts?.accountId;
    const params = new URLSearchParams();
    // if (filter?.updatedSince != undefined) {
    //   params.set("from_time", filter?.updatedSince.toString());
    // }
    // if (filter?.chid) {
    //   params.set("chid", filter?.chid);
    // }
    // if (filter?.limit != undefined) {
    //   params.set("limit", filter?.limit.toString());
    // }
    if (params.size > 0) {
      this.nextUrl = `/orgs/${opts?.accountId ?? "myOrg"}/distributions?${params.toString()}`;
    } else {
      this.nextUrl = `/orgs/${opts?.accountId ?? "myOrg"}/distributions`;
    }
  }
  async *[Symbol.asyncIterator](): AsyncIterableIterator<Distribution> {
    // TODO: we shouldn't need to do this.
    if (!this.accountId) {
      this.accountId = await this.client.accountId();
    }
    while (1) {
      if (this.nextUrl) {
        const resp = await this.client.request(this.nextUrl);
        if (resp.ok) {
          const result: PagedResponse<FullDistribution> =
            (await resp.json()) as PagedResponse<FullDistribution>;
          for (const r of result.data) {
            yield new Distribution(this.accountId, r);
          }
          if (result.links?.next) {
            this.nextUrl = result.links.next;
          } else {
            break;
          }
        } else {
          const err = await resp.json();
          throw new Error(err);
        }
      }
    }
  }
}

export interface SubmitStartParams {
  project?: string;
  chid: string;
  fds_version: string;
  instance_type: NCores | InstanceType;
  placement?: "cloud";
}

export interface UploadProgressResult {
  id: string;
  status: UploadStatus;
}

export type UploadStatus = "running" | "completed" | "failed";

export interface CurrentRates {
  instant: CurrentRate;
  average: CurrentRate;
}

export interface CurrentRate {
  per_hour: MoneyCentsCurrency;
  per_day: MoneyCentsCurrency;
  per_month: MoneyCentsCurrency;
}

export type MoneyCentsCurrency = [string, number];

export interface PublicInvoiceSimple {
  id: string;
  created: Date;
  number: string;
  paid: boolean;
  // pub period: Period,
  total: [string, number];
}

// export enum Currency {
//   Aud = "aud",
//   Usd = "usd",
//   Gbp = "gbp",
// }

export interface UserList {
  users: UserInfo[];
}

// TODO: this is a polyfill and should be removed when possible.
function readableStreamFromAsyncIterator<T>(
  iterator: AsyncIterableIterator<T>,
): ReadableStream<T> {
  return new ReadableStream({
    async pull(controller) {
      const { value, done } = await iterator.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
  });
}

/** Available FDS versions that Smoke Cloud will accept. */
export const fdsVersions = [
  "5.5.3",
  "6.1.2",
  "6.2.0",
  "6.3.0",
  "6.3.1",
  "6.3.2",
  "6.4.0",
  "6.5.0",
  "6.5.1",
  "6.5.2",
  "6.5.3",
  "6.6.0",
  "6.7.0",
  "6.7.1",
  "6.7.3",
  "6.7.4",
  "6.7.5",
  "6.7.6",
  "6.7.7",
  "6.7.8",
  "6.7.9",
  "6.8.0",
  "6.9.0",
  "6.9.1",
  "6.10.0",
  "6.10.1",
];

/** Tabs from a /me/workspace_tabs response. An API from before tabs could be
 * workspaces only sends `project_ids`. */
function tabsFromResponse(data: {
  project_ids?: string[];
  tabs?: WorkspaceTab[];
}): WorkspaceTab[] {
  return (
    data.tabs ??
    (data.project_ids ?? []).map((id) => ({ kind: "project" as const, id }))
  );
}
