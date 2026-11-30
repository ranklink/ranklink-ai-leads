"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/automations/StatusBadge";
import { automationApi } from "@/services/automation.service";
import type { WeeklyProspectingInput } from "@/types/automation";
import { useToast } from "@/components/ui/toast";

const initialForm: WeeklyProspectingInput = {
  keyword: "",
  location: "Monaco",
  senderName: "",
  offer: "",
  qualificationCriteria: "Small businesses in this niche with verifiable signs their website or online presence could be improved. Treat missing source data as unknown.",
  limit: 10,
  minimumScore: 50,
  website: "ANY",
};

export default function WeeklyProspectingPage() {
  const [form, setForm] = useState(initialForm);
  const [error, setError] = useState<string | null>(null);
  const requestKey = useRef<string | null>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const submissions = useQuery({ queryKey: ["weekly-prospecting"], queryFn: () => automationApi.weeklyProspecting() });
  const configuration = useQuery({ queryKey: ["automation-configuration"], queryFn: automationApi.configuration });
  const submit = useMutation({
    mutationFn: (input: WeeklyProspectingInput) => {
      requestKey.current ??= window.crypto.randomUUID().replaceAll("-", "");
      return automationApi.submitWeeklyProspecting(input, requestKey.current);
    },
    onSuccess: () => {
      requestKey.current = null;
      setError(null);
      setForm(current => ({ ...current, keyword: "" }));
      toast({ variant: "success", title: "Prospecting started", description: "The worker will discover businesses and prepare reviewable agent results." });
      void queryClient.invalidateQueries({ queryKey: ["weekly-prospecting"] });
      void queryClient.invalidateQueries({ queryKey: ["automation-runs"] });
      void queryClient.invalidateQueries({ queryKey: ["campaigns"] });
    },
    onError: failure => setError(failure instanceof Error ? failure.message : "Unable to start prospecting."),
  });

  function update<K extends keyof WeeklyProspectingInput>(key: K, value: WeeklyProspectingInput[K]) {
    requestKey.current = null;
    setForm(current => ({ ...current, [key]: value }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    try {
      await submit.mutateAsync(form);
    } catch {
      // The mutation displays its actionable error below and preserves the request key for safe retry.
    }
  }

  return <div className="space-y-6">
    <header>
      <p className="text-sm font-semibold uppercase tracking-wide text-primary">Weekly niche intake</p>
      <h1 className="mt-1 text-3xl font-bold">Find foreign prospects</h1>
      <p className="mt-2 max-w-3xl text-muted-foreground">Enter this week’s niche and target market. Leado queues one draft-only run through business discovery, qualification, contact enrichment, and outreach drafting.</p>
    </header>

    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(18rem,0.7fr)]">
      <Card>
        <CardHeader><CardTitle>Start this week’s run</CardTitle><CardDescription>Each submission runs once. Submit another niche next week for a new one-time run.</CardDescription></CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Business niche"><Input required minLength={2} maxLength={100} placeholder="e.g. independent dental clinics" value={form.keyword} onChange={event => update("keyword", event.target.value)} /></Field>
              <Field label="Target country, city, or region"><Input required minLength={2} maxLength={200} placeholder="e.g. Monaco or Nice, France" value={form.location} onChange={event => update("location", event.target.value)} /></Field>
              <Field label="Your name"><Input required minLength={2} maxLength={100} value={form.senderName} onChange={event => update("senderName", event.target.value)} /></Field>
              <Field label="Businesses to process"><Input type="number" required min={1} max={20} value={form.limit} onChange={event => update("limit", Number(event.target.value))} /></Field>
              <Field label="Lead website filter"><Select value={form.website} onChange={event => update("website", event.target.value as WeeklyProspectingInput["website"])}><option value="ANY">Any source listing</option><option value="HAS_WEBSITE">Website listed by source</option><option value="NO_WEBSITE">Website not listed by source</option></Select></Field>
              <Field label="Minimum score"><Input type="number" required min={0} max={100} value={form.minimumScore} onChange={event => update("minimumScore", Number(event.target.value))} /></Field>
            </div>
            <Field label="Your service and approved claims"><textarea required minLength={10} maxLength={2000} className="min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" placeholder="Describe the website, social media, or other service you offer. Include only claims you approve." value={form.offer} onChange={event => update("offer", event.target.value)} /></Field>
            <Field label="What makes a good prospect?"><textarea required minLength={10} maxLength={2000} className="min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={form.qualificationCriteria} onChange={event => update("qualificationCriteria", event.target.value)} /></Field>
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-muted-foreground">
              Leads are found through OpenStreetMap and may be incomplete. A missing website in OSM is not proof the business has no website. Social-profile data is not connected, so social activity may remain unknown. Email sending stays off; agents prepare drafts for review.
            </div>
            {configuration.data && <p className="text-xs text-muted-foreground">Provider status: AI {configuration.data.aiConfigured ? "ready" : "fallback only"} · Hunter {configuration.data.hunterConfigured ? "ready" : "not configured"} · outbound sending {configuration.data.outboundEnabled ? "enabled" : "disabled"}</p>}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button disabled={submit.isPending}>{submit.isPending ? "Queueing prospecting…" : "Start this week’s prospecting"}</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Recent weekly runs</CardTitle><CardDescription>Track discovery and agent progress for each submitted niche.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {submissions.isLoading && <p className="text-sm text-muted-foreground">Loading runs…</p>}
          {submissions.isError && <p role="alert" className="text-sm text-destructive">Could not load weekly runs. Check the backend and database connection.</p>}
          {!submissions.isLoading && !submissions.isError && !submissions.data?.length && <p className="text-sm text-muted-foreground">No weekly niches submitted yet.</p>}
          {submissions.data?.map(item => <Link id={`run-${item.runId}`} key={item.id} href={`/automations/${item.runId}`} className="block rounded-lg border p-4 transition-colors hover:bg-muted/40">
            <div className="flex items-start justify-between gap-3"><div><p className="font-medium">{item.keyword}</p><p className="mt-1 text-xs text-muted-foreground">{item.location} · {new Date(item.createdAt).toLocaleString()}</p></div><StatusBadge status={item.status} /></div>
            <p className="mt-3 text-xs text-muted-foreground">Stage: {item.stage} · {item.resultCount} businesses · {item.assessmentCount} assessments</p>
            {item.errorMessage && <p className="mt-2 text-sm text-destructive">{item.errorMessage}</p>}
          </Link>)}
        </CardContent>
      </Card>
    </div>
  </div>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1 text-sm"><span className="font-medium">{label}</span>{children}</label>;
}
