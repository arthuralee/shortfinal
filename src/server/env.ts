export interface RadioBudgetNamespace {
  getByName(name: string): {
    fetch(request: Request): Promise<Response>;
  };
}

export interface RadioEnv {
  OPENAI_API_KEY?: string;
  RADIO_PLAYER_DAILY_LIMIT?: string;
  RADIO_GLOBAL_DAILY_LIMIT?: string;
  RADIO_PLAYER_CONCURRENCY?: string;
  RADIO_SPECULATIVE?: string;
  RADIO_PRICE_USD?: string;
  RADIO_BUDGET?: RadioBudgetNamespace;
  radioBudgetRequired?: boolean;
  waitForRadioRelease?: (release: Promise<void>) => void;
}

export interface CloudflareEnv extends RadioEnv {
  ASSETS: { fetch(request: Request): Promise<Response> | Response };
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
}
