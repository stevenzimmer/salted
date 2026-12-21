import { handleMonthlyCron } from "@/reporting/cron";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
export function GET(request: Request) {
  return handleMonthlyCron(request);
}
export {
  GET as HEAD,
  GET as POST,
  GET as PUT,
  GET as PATCH,
  GET as DELETE,
  GET as OPTIONS,
};
