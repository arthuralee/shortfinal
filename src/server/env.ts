export interface RadioEnv {
  OPENAI_API_KEY?: string;
}

export interface CloudflareEnv extends RadioEnv {
  ASSETS: { fetch(request: Request): Promise<Response> | Response };
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
}
