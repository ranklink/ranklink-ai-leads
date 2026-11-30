"use client";
import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { getCountries, getStatesOfCountry } from "@countrystatecity/countries-browser";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { searchLeads, type SearchLeadsPayload } from "@/services/leads.service";
import { automationApi } from "@/services/automation.service";
import { LeadsTable } from "@/components/leads/LeadsTable";
import type { Lead } from "@/types/lead";
import { Loader2, Search, Building2, MapPin, Users, Globe } from "lucide-react";

const schema = z.object({
  keyword: z.string().min(2, "Min 2 chars").max(100),
  location: z.string().min(2, "Min 2 chars").max(200),
  limit: z.coerce.number().int().min(1).max(100),
  website: z.enum(["ANY", "HAS_WEBSITE", "NO_WEBSITE"]),
  provider: z.enum(["OPENSTREETMAP", "GOOGLE_PLACES"]),
});

type FormValues = z.infer<typeof schema>;

export function LeadSearchForm({
  initialKeyword,
  initialLocation,
  onKeywordChange,
  onLocationChange,
}: {
  initialKeyword?: string;
  initialLocation?: string;
  onKeywordChange?: (v: string) => void;
  onLocationChange?: (v: string) => void;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const configuration = useQuery({ queryKey: ["automation", "configuration"], queryFn: automationApi.configuration, staleTime: 60_000 });
  const countriesQuery = useQuery({ queryKey: ["location-data", "countries"], queryFn: getCountries, staleTime: 24 * 60 * 60 * 1000, retry: 1 });
  const [countryCode, setCountryCode] = React.useState(initialLocation && initialLocation.trim().toLowerCase() !== "monaco" ? "" : "MC");
  const [countrySearch, setCountrySearch] = React.useState(initialLocation && initialLocation.trim().toLowerCase() !== "monaco" ? "" : "Monaco");
  const [stateSearch, setStateSearch] = React.useState("");
  const countries = React.useMemo(() => [...(countriesQuery.data ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [countriesQuery.data]);
  React.useEffect(() => {
    if (initialLocation === undefined || countries.length === 0) return;
    const normalizedLocation = initialLocation.trim().toLocaleLowerCase();
    const matchedCountry = countries.find((country) => normalizedLocation === country.name.toLocaleLowerCase() || normalizedLocation.endsWith(`, ${country.name.toLocaleLowerCase()}`));
    if (matchedCountry) {
      setCountryCode(matchedCountry.iso2);
      setCountrySearch(matchedCountry.name);
    }
  }, [countries, initialLocation]);
  const statesQuery = useQuery({
    queryKey: ["location-data", "states", countryCode],
    queryFn: () => getStatesOfCountry(countryCode),
    enabled: Boolean(countryCode),
    staleTime: 24 * 60 * 60 * 1000,
    retry: 1,
  });
  const states = React.useMemo(() => [...(statesQuery.data ?? [])].sort((a, b) => a.name.localeCompare(b.name)), [statesQuery.data]);

  const { register, handleSubmit, formState: { errors }, setValue, watch } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      keyword: initialKeyword ?? "Restaurant",
      location: initialLocation ?? "Monaco",
      limit: 20,
      website: "ANY",
      provider: "OPENSTREETMAP",
    },
  });

  const keywordWatch = watch("keyword");
  const locationWatch = watch("location");
  const providerWatch = watch("provider");

  // sync external changes (AI niche picker)
  React.useEffect(() => {
    if (initialKeyword !== undefined && initialKeyword !== keywordWatch) setValue("keyword", initialKeyword);
  }, [initialKeyword]); // eslint-disable-line
  React.useEffect(() => {
    if (initialLocation !== undefined && initialLocation !== locationWatch) setValue("location", initialLocation);
  }, [initialLocation]); // eslint-disable-line

  // bubble internal changes up so AI panel stays in sync
  React.useEffect(() => { onKeywordChange?.(keywordWatch); }, [keywordWatch]); // eslint-disable-line
  React.useEffect(() => { onLocationChange?.(locationWatch); }, [locationWatch]); // eslint-disable-line

  const mutation = useMutation({
    mutationFn: (data: FormValues) => {
      const payload: SearchLeadsPayload = {
        keyword: data.keyword,
        location: data.location,
        limit: Number(data.limit),
        website: data.website,
        provider: data.provider,
      };
      return searchLeads(payload);
    },
    onSuccess: (data, variables) => {
      if (variables.provider === "OPENSTREETMAP") {
        qc.invalidateQueries({ queryKey: ["leads"] });
        qc.invalidateQueries({ queryKey: ["searches"] });
        qc.invalidateQueries({ queryKey: ["dashboard"] });
      }
      if (variables.provider === "OPENSTREETMAP") {
        try {
          localStorage.setItem("lastLeadSearch", JSON.stringify({
            keyword: variables.keyword,
            location: variables.location,
            searchId: data.data.searchId,
            createdAt: new Date().toISOString(),
          }));
        } catch {}
      }
      if (data.data.searchId) router.push(`/searches/${data.data.searchId}`);
    },
  });

  const onSubmit = (values: FormValues) => mutation.mutate(values);

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="lead-search-form">
      <div className="lead-search-form-heading">
        <div>
          <p className="lead-search-form-kicker">BUILD YOUR PROSPECT LIST</p>
          <h2 id="lead-search-title">Find local businesses</h2>
          <p className="lead-search-form-description">Set your market and we’ll surface businesses that fit.</p>
        </div>
        <span className="lead-search-source"><MapPin aria-hidden="true" size={15} /> {providerWatch === "GOOGLE_PLACES" ? "Google Places data" : "OpenStreetMap data"}</span>
      </div>

      <div className="lead-search-grid">
        <div className="lead-search-field lead-search-field--wide">
          <Label htmlFor="lead-keyword" className="lead-search-label">Business or keyword</Label>
          <div className="lead-search-input-wrap">
            <Building2 aria-hidden="true" className="lead-search-field-icon" />
            <Input id="lead-keyword" placeholder="e.g. independent dentists" className="lead-search-input" aria-invalid={!!errors.keyword} aria-describedby={errors.keyword ? "lead-keyword-error" : undefined} {...register("keyword")} />
          </div>
          {errors.keyword && <p id="lead-keyword-error" className="lead-search-error" role="alert">{errors.keyword.message}</p>}
        </div>
        <div className="lead-search-field lead-search-field--wide">
          <Label htmlFor="lead-country" className="lead-search-label">Country and state / region</Label>
          <div className="grid grid-cols-2 gap-2">
            <div className="lead-search-select-wrap">
              <Globe aria-hidden="true" className="lead-search-field-icon" />
              <Input
                id="lead-country"
                className="lead-search-input"
                list="lead-country-options"
                placeholder="Type to search country…"
                value={countrySearch}
                onChange={(event) => {
                  const nextCountryName = event.target.value;
                  const nextCountry = countries.find((country) => country.name.toLocaleLowerCase() === nextCountryName.trim().toLocaleLowerCase());
                  setCountrySearch(nextCountryName);
                  setCountryCode(nextCountry?.iso2 ?? "");
                  setStateSearch("");
                  if (nextCountry) setValue("location", nextCountry.name, { shouldValidate: true, shouldDirty: true });
                }}
                aria-label="Country"
                autoComplete="off"
              />
              <datalist id="lead-country-options">
                {countries.map((country) => <option key={country.iso2} value={country.name} label={`${country.emoji} ${country.name}`} />)}
              </datalist>
            </div>
            <div className="lead-search-select-wrap">
              <MapPin aria-hidden="true" className="lead-search-field-icon" />
              <Input
                id="lead-state"
                className="lead-search-input"
                list="lead-state-options"
                placeholder={statesQuery.isLoading ? "Loading regions…" : !countryCode ? "Choose country first" : states.length ? "Type to search state / region…" : "No regions listed"}
                value={stateSearch}
                disabled={!countryCode || statesQuery.isLoading || states.length === 0}
                onChange={(event) => {
                  const nextStateName = event.target.value;
                  const state = states.find((option) => option.name.toLocaleLowerCase() === nextStateName.trim().toLocaleLowerCase());
                  setStateSearch(nextStateName);
                  const country = countries.find((option) => option.iso2 === countryCode);
                  if (state && country) setValue("location", `${state.name}, ${country.name}`, { shouldValidate: true, shouldDirty: true });
                }}
                aria-label="State or region"
                autoComplete="off"
              />
              <datalist id="lead-state-options">
                {states.map((state) => <option key={state.id} value={state.name} />)}
              </datalist>
            </div>
          </div>
          {countriesQuery.isError && <p className="lead-search-error" role="status">Country options are unavailable. You can still enter any location below.</p>}
          {statesQuery.isError && <p className="lead-search-error" role="status">State / region options are unavailable. You can still enter any location below.</p>}
          <p className="text-xs text-muted-foreground">Location data: <a href="https://github.com/dr5hn/countries-states-cities-database" target="_blank" rel="noreferrer" className="underline">Countries States Cities Database</a> (ODbL).</p>
          <div className="lead-search-input-wrap">
            <MapPin aria-hidden="true" className="lead-search-field-icon" />
            <Input
              id="lead-location"
              placeholder="City, state, or any location (e.g. Monaco)"
              className="lead-search-input"
              aria-invalid={!!errors.location}
              aria-describedby={errors.location ? "lead-location-error" : undefined}
              {...register("location", { onChange: () => setStateSearch("") })}
            />
          </div>
          {errors.location && <p id="lead-location-error" className="lead-search-error" role="alert">{errors.location.message}</p>}
        </div>
        <div className="lead-search-field">
          <Label htmlFor="lead-limit" className="lead-search-label">Number of leads</Label>
          <div className="lead-search-select-wrap">
            <Users aria-hidden="true" className="lead-search-field-icon" />
            <Select id="lead-limit" className="lead-search-select" {...register("limit")}>
              <option value={10}>10 leads</option>
              <option value={20}>20 leads</option>
              <option value={40}>40 leads</option>
              <option value={60}>60 leads</option>
              <option value={100}>100 leads</option>
            </Select>
          </div>
        </div>
        <div className="lead-search-field">
          <Label htmlFor="lead-provider" className="lead-search-label">Search provider</Label>
          <div className="lead-search-select-wrap">
            <MapPin aria-hidden="true" className="lead-search-field-icon" />
            <Select id="lead-provider" className="lead-search-select" {...register("provider")}>
              <option value="OPENSTREETMAP">OpenStreetMap (free)</option>
              <option value="GOOGLE_PLACES" disabled={!configuration.data?.googlePlacesConfigured}>Google Places{configuration.data?.googlePlacesConfigured ? "" : " (API key required)"}</option>
            </Select>
          </div>
        </div>
        <div className="lead-search-field">
          <Label htmlFor="lead-website" className="lead-search-label">Website</Label>
          <div className="lead-search-select-wrap">
            <Globe aria-hidden="true" className="lead-search-field-icon" />
            <Select id="lead-website" className="lead-search-select" {...register("website")}>
              <option value="ANY">Any</option>
              <option value="HAS_WEBSITE">Has a website</option>
              <option value="NO_WEBSITE">Website not listed</option>
            </Select>
          </div>
        </div>
      </div>

      {providerWatch === "GOOGLE_PLACES" && <p className="lead-search-form-description">Google Places may incur usage charges. Google returns up to 60 results per search; add GOOGLE_PLACES_API_KEY to the backend environment to enable it.</p>}

      {mutation.isError && <p className="lead-search-error" role="alert">{(mutation.error as Error).message}</p>}
      {mutation.isSuccess && <p className="lead-search-success" role="status">Found {mutation.data?.data?.resultCount} leads.</p>}

      <div className="lead-search-form-footer">
        <p>{providerWatch === "GOOGLE_PLACES" ? <>Results use Google Places data. See <a href="https://developers.google.com/maps/documentation/places/web-service/policies" target="_blank" rel="noreferrer" className="underline">Google Places policies</a>. </> : <>Results use OpenStreetMap data. <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline">© OpenStreetMap contributors</a>. </>}Missing website details mean “not listed,” not necessarily no website.</p>
        <Button type="submit" disabled={mutation.isPending} className="lead-search-submit">
          {mutation.isPending ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Searching...</> : <><Search className="w-4 h-4 mr-2" />Find leads</>}
        </Button>
      </div>
      {mutation.isSuccess && mutation.variables?.provider === "GOOGLE_PLACES" && (
        <section className="mt-6 rounded-lg border bg-card p-4 text-card-foreground" aria-label="Google Places search results">
          <p className="mb-3 text-sm font-medium" translate="no">Google Maps</p>
          <LeadsTable leads={(mutation.data?.data?.leads ?? []) as Lead[]} showActions={false} mapLinkLabel="Google profile" />
          <p className="mt-3 text-xs text-muted-foreground">Google Maps results are temporary and are not saved in lead history.</p>
        </section>
      )}
    </form>
  );
}
