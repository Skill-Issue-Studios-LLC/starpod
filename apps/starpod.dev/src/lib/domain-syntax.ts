// What someone types as their domain, read without the public suffix list,
// so the browser can check it as they type. Whether it is an apex is
// domain-name.ts's to say, on the server.

export type ReadDomain = { ok: true; host: string } | { ok: false; problem: string };

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/** Accepts what people paste: `https://www.MyShow.fm/episodes`, `myshow.fm.`, an internationalized name. */
export function readDomain(input: string, sitesDomain: string): ReadDomain {
  let host = input.trim().toLowerCase();
  if (!host)
    return {
      ok: false,
      problem: 'Type the domain you want to use, like myshow.fm.'
    };
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^[^/@]*@/, '');
  host = host.split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/\.$/, '');
  try {
    // Turns an internationalized name into the ASCII form DNS uses.
    host = new URL(`http://${host}`).hostname;
  } catch {
    return { ok: false, problem: `“${input.trim()}” is not a domain name.` };
  }
  const labels = host.split('.');
  if (
    labels.length < 2 ||
    host.length > 253 ||
    !labels.every((label) => LABEL.test(label)) ||
    !/^([a-z]{2,63}|xn--[a-z0-9-]+)$/.test(labels.at(-1)!)
  ) {
    return {
      ok: false,
      problem: `“${input.trim()}” is not a domain name. Try something like myshow.fm.`
    };
  }
  if (host === sitesDomain || host.endsWith(`.${sitesDomain}`)) {
    return {
      ok: false,
      problem: `That is already your free ${sitesDomain} address. Enter a domain you own.`
    };
  }
  return { ok: true, host };
}
