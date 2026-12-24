import { auth } from '@/auth'

export async function canManageSettings(): Promise<boolean> {
  return process.env.AUTH_DISABLED === 'true' || !!(await auth())?.user
}
