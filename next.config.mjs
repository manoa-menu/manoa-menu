/** @type {import('next').NextConfig} */
const nextConfig = {
  agentRules: false,
  allowedDevOrigins: ['127.0.0.1', '192.168.1.74'],
  serverExternalPackages: ['pdf-parse', 'pdfjs-dist'],
};

export default nextConfig;
