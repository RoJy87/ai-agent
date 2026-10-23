import OpenAI from "openai";
import {
  LM_STUDIO_BASE_URL,
  LM_STUDIO_API_KEY,
  MODEL_PROFILES,
  DEFAULT_PROFILE,
} from "../config.js";
import type { ModelProfile } from "../config.js";

let _client: OpenAI | null = null;
let _activeProfile: ModelProfile = { ...MODEL_PROFILES[DEFAULT_PROFILE] };

export function getClient(): OpenAI {
  if (!_client) {
    _client = new OpenAI({
      baseURL: LM_STUDIO_BASE_URL,
      apiKey: LM_STUDIO_API_KEY,
    });
  }
  return _client;
}

export function getProfile(): ModelProfile {
  return _activeProfile;
}

export function setProfile(name?: string, model?: string): ModelProfile {
  if (name && name in MODEL_PROFILES) {
    _activeProfile = { ...MODEL_PROFILES[name] };
  } else if (model) {
    _activeProfile = { ...MODEL_PROFILES[DEFAULT_PROFILE], model };
  } else {
    _activeProfile = { ...MODEL_PROFILES[DEFAULT_PROFILE] };
  }
  return _activeProfile;
}
