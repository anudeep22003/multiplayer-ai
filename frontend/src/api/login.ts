import { z } from "zod";
import { api } from "@/api/client";
import { SessionSchema } from "@/features/login/session";

const LoginRoute = "/auth/login";

interface LoginRequest {
  username: string;
}

const LoginResponseSchema = SessionSchema.extend({ isNew: z.boolean() });
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export async function login(username: string): Promise<LoginResponse> {
  const request: LoginRequest = { username };
  const { data } = await api.post<unknown>(LoginRoute, request);

  const parsed = LoginResponseSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error("The login service returned an invalid response.");
  }

  return parsed.data;
}
