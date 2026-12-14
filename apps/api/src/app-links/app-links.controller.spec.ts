import type { ConfigService } from '@nestjs/config';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Response } from 'express';
import { NotFoundException } from '@nestjs/common';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { Env } from '../config/env';
import { AppLinksController, detectPlatform } from './app-links.controller';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const IPAD_DESKTOP =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0';

function controller(env: Partial<Env>) {
  const config = { get: (k: keyof Env) => env[k] } as unknown as ConfigService<Env, true>;
  return new AppLinksController(config);
}

describe('detectPlatform', () => {
  it('iPhone, iPad va Android aniqlanadi', () => {
    expect(detectPlatform(IPHONE)).toBe('ios');
    expect(detectPlatform(IPAD_DESKTOP)).toBe('ios');
    expect(detectPlatform(ANDROID)).toBe('android');
    expect(detectPlatform(DESKTOP)).toBe('other');
    expect(detectPlatform(undefined)).toBe('other');
  });
});

describe('GET app/download', () => {
  const ios = 'https://apps.apple.com/app/id1';
  const android = 'https://play.google.com/store/apps/details?id=uz.clubpass';

  it("telefon turiga qarab do'konga yo'naltiradi", () => {
    const c = controller({
      APP_IOS_URL: ios,
      APP_ANDROID_URL: android,
      TELEGRAM_BOT_USERNAME: 'b',
    });
    expect(c.download(IPHONE)).toEqual({ url: ios, statusCode: 302 });
    expect(c.download(ANDROID)).toEqual({ url: android, statusCode: 302 });
    expect(c.download(DESKTOP).url).toBe(android);
  });

  it("havola berilmagan bo'lsa — Telegram bot", () => {
    const c = controller({ TELEGRAM_BOT_USERNAME: 'clubpass_bot' });
    expect(c.download(IPHONE).url).toBe('https://t.me/clubpass_bot');
    expect(c.download(ANDROID).url).toBe('https://t.me/clubpass_bot');
  });
});

describe('GET app/agent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cp-agent-'));
  const zip = join(dir, 'agent.zip');
  writeFileSync(zip, Buffer.alloc(1234));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function fakeRes() {
    return { redirect: vi.fn(), download: vi.fn(), set: vi.fn() };
  }

  it("sozlanmagan bo'lsa — mavjud emas va 404", () => {
    const c = controller({});
    expect(c.agentInfo()).toEqual({
      available: false,
      fileName: 'ClubPassAgent-win-x64.zip',
      sizeBytes: null,
      connectorAvailable: false,
    });
    expect(() => c.agentDownload(fakeRes() as unknown as Response)).toThrow(NotFoundException);
  });

  it("fayl yo'li noto'g'ri bo'lsa — mavjud emas", () => {
    const c = controller({ AGENT_DOWNLOAD_FILE: join(dir, 'yoq.zip') });
    expect(c.agentInfo().available).toBe(false);
  });

  it('serverdagi zip hajmi bilan beriladi', () => {
    const c = controller({ AGENT_DOWNLOAD_FILE: zip });
    expect(c.agentInfo()).toMatchObject({ available: true, sizeBytes: 1234 });
    const res = fakeRes();
    c.agentDownload(res as unknown as Response);
    expect(res.download).toHaveBeenCalledWith(zip, 'ClubPassAgent-win-x64.zip');
  });

  it("tashqi havola ustun — yo'naltiradi", () => {
    const url = 'https://cdn.example.uz/agent.zip';
    const c = controller({ AGENT_DOWNLOAD_URL: url, AGENT_DOWNLOAD_FILE: zip });
    expect(c.agentInfo()).toMatchObject({ available: true, sizeBytes: null });
    const res = fakeRes();
    c.agentDownload(res as unknown as Response);
    expect(res.redirect).toHaveBeenCalledWith(302, url);
    expect(res.download).not.toHaveBeenCalled();
  });
});
