// Server-side helper to inspect configured AI Video providers without leaking secrets.

export interface ConfiguredVideoProviders {
  veo: boolean;
  fal: boolean;
  replicate: boolean;
  hf_wan: boolean;
  cloudflare_cinema: boolean;
}

export function getConfiguredVideoProviders(): ConfiguredVideoProviders {
  return {
    veo:
      process.env.ENABLE_GOOGLE_VEO === 'true' &&
      Boolean(process.env.GEMINI_API_KEY?.trim()),
    fal: Boolean(process.env.FAL_KEY?.trim()),
    replicate: Boolean(process.env.REPLICATE_API_TOKEN?.trim()),
    hf_wan: Boolean(process.env.HUGGINGFACE_API_KEY?.trim()),
    cloudflare_cinema: Boolean(
      process.env.CLOUDFLARE_ACCOUNT_ID?.trim() &&
        process.env.CLOUDFLARE_API_TOKEN?.trim()
    ),
  };
}
