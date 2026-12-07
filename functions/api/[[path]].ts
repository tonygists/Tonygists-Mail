import { handleRequest, normalizeWorkerEnv, Env } from "../../worker/index";

export async function onRequest(context: { request: Request; env: any; waitUntil: (promise: Promise<any>) => void }): Promise<Response> {
  const env = normalizeWorkerEnv(context.env);
  return handleRequest(context.request, env, context);
}
