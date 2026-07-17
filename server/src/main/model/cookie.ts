import type { CookiesSetDetails } from 'electron';

/// Cookie交换格式
export interface CookieExchangeEntry {
  name: string;
  value: string;
  domain: string | undefined;
  path: string | undefined;
  expires: number | undefined;
  httpOnly: boolean | undefined;
  secure: boolean | undefined;
  session: boolean | undefined;
}

export interface CookieExchangeUrl {
  url: string;
  cookies: CookieExchangeEntry[];
}

export type CookieExchangeSet = CookieExchangeUrl[]

export const exchangeCookie2ElectronCookie = (cookies: CookieExchangeSet): CookiesSetDetails[] => {
    const details: CookiesSetDetails[] = [];
    for (const urlEntry of cookies) {
        const url = urlEntry.url;

        for (const entry of urlEntry.cookies) {
            details.push({
                url: url,
                name: entry.name,
                value: entry.value,
                path: entry.path,
                expirationDate: entry.expires,
                httpOnly: entry.httpOnly,
                secure: entry.secure,
                sameSite: 'no_restriction'
            } as CookiesSetDetails);
        }
    }

    return details;
};