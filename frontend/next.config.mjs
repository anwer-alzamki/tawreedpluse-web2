import dns from 'node:dns';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

// Fix getaddrinfo ENOTFOUND on macOS/Node 18+ when resolving dual-stack IPv4/IPv6 hostnames
if (dns && typeof dns.setDefaultResultOrder === 'function') {
  dns.setDefaultResultOrder('ipv4first');
}

const apiTarget = process.env.API_PROXY_TARGET || 'https://shely-backend-74mb.vercel.app';

/** @type {(phase: string) => import('next').NextConfig} */
export default function createNextConfig(phase) {
  return {
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? '.next-dev' : '.next',
    reactStrictMode: true,
    output: 'standalone',
    poweredByHeader: false,
    images: {
      remotePatterns: [
        { protocol: 'https', hostname: '**' },
        { protocol: 'http', hostname: 'localhost' },
        { protocol: 'http', hostname: '127.0.0.1' },
      ],
    },
    async rewrites() {
      return [
        { source: '/api/v1/:path*', destination: `${apiTarget}/api/v1/:path*` },
        // Locally stored uploads served by the API
        { source: '/uploads/:path*', destination: `${apiTarget}/uploads/:path*` },
        // Bundled catalog artwork served by the API
        { source: '/images/:path*', destination: `${apiTarget}/images/:path*` },
      ];
    },
    async headers() {
      return [
        {
          source: '/:path*',
          headers: [
            { key: 'X-Content-Type-Options', value: 'nosniff' },
            { key: 'X-Frame-Options', value: 'DENY' },
            { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          ],
        },
      ];
    },
  };
}
