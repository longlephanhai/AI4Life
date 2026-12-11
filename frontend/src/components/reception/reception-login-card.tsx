import * as React from "react"
import { Lock, LogIn, ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { useStaffAuth } from "@/hooks/use-signbridge"

export function ReceptionLoginCard() {
  const { loginMutation } = useStaffAuth()
  const [username, setUsername] = React.useState("")
  const [password, setPassword] = React.useState("")

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !password) return
    loginMutation.mutate({ username: username.trim(), password })
  }

  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 py-10">
      <Card className="space-y-6 p-6 sm:p-8">
        <div className="space-y-2 text-center">
          <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Lock className="size-6" aria-hidden />
          </div>
          <h2 className="font-display text-xl font-bold tracking-tight">
            Đăng nhập Bàn Tiếp Nhận
          </h2>
          <p className="text-sm text-muted-foreground">
            Đăng nhập bằng tài khoản nhân viên y tế để tiếp nhận và điều phối ca bệnh.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="staff-username"
              className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
            >
              Tên đăng nhập
            </label>
            <input
              id="staff-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Nhập tên đăng nhập..."
              className="h-10 w-full rounded-md border bg-background px-3 text-sm focus:ring-2 focus:ring-ring focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="staff-password"
              className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
            >
              Mật khẩu
            </label>
            <input
              id="staff-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Nhập mật khẩu..."
              className="h-10 w-full rounded-md border bg-background px-3 text-sm focus:ring-2 focus:ring-ring focus:outline-none"
            />
          </div>

          {loginMutation.isError && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              <span>
                {loginMutation.error instanceof Error
                  ? loginMutation.error.message
                  : "Đăng nhập thất bại."}
              </span>
            </div>
          )}

          <Button
            type="submit"
            className="w-full gap-2 font-semibold"
            loading={loginMutation.isPending}
            disabled={!username.trim() || !password}
          >
            <LogIn className="size-4" />
            Vào Bàn Tiếp Nhận
          </Button>
        </form>
      </Card>
    </div>
  )
}
