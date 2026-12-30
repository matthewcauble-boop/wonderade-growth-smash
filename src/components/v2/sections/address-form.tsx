"use client"
import { trackMeta } from "@/components/meta-pixel"
import { useState, useEffect, useRef } from "react"
import { useSearchParams, useRouter } from "next/navigation"
import { useLoadScript } from "@react-google-maps/api"
import Link from "next/link"
import { MapPin, Phone } from "lucide-react"

const libraries = ["places"];

export function AddressForm() {
    const searchParams = useSearchParams()
    const router = useRouter()
    // homepage signups arrive with ?email=; people from blog posts, Food Stories and the footer don't, so ask them here
    const emailParam = (searchParams ? searchParams.get("email") : "") || ""
    const [typedEmail, setTypedEmail] = useState("")
    const email = emailParam || typedEmail.trim()
    
    const [firstName, setFirstName] = useState("")
    const [lastName, setLastName] = useState("")
    const [addressDetails, setAddressDetails] = useState({ street: "", city: "", state: "", zip: "" })
    const [status, setStatus] = useState<"idle" | "loading" | "success" | "error">("idle")
    const [errorMessage, setErrorMessage] = useState("")

    const [inputValue, setInputValue] = useState("")
    const [suggestions, setSuggestions] = useState<any[]>([])
    const [open, setOpen] = useState(false)          // the suggestion list is showing
    const [selected, setSelected] = useState("")      // the street the box was filled with by a pick ("" = typed by hand)
    const [unit, setUnit] = useState("")
    const [phone, setPhone] = useState("")
    const [smsConsent, setSmsConsent] = useState(false)   // never pre-checked: texts need the customer's own yes
    const reqId = useRef(0)                           // only the newest suggestion request may fill the list
    const boxRef = useRef<HTMLDivElement>(null)

    // close the list on a tap/click anywhere outside it, and on Escape
    useEffect(() => {
        const onDown = (e: MouseEvent | TouchEvent) => {
            if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
        }
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
        document.addEventListener("mousedown", onDown)
        document.addEventListener("touchstart", onDown)
        document.addEventListener("keydown", onKey)
        return () => {
            document.removeEventListener("mousedown", onDown)
            document.removeEventListener("touchstart", onDown)
            document.removeEventListener("keydown", onKey)
        }
    }, [])

    // Prevent hydration mismatch
    const [isMounted, setIsMounted] = useState(false);
    useEffect(() => setIsMounted(true), []);

    // if Google Maps never loads (blocked, quota, slow network), fall back to typing the address by hand
    const [mapsTimedOut, setMapsTimedOut] = useState(false);
    useEffect(() => { const t = setTimeout(() => setMapsTimedOut(true), 6000); return () => clearTimeout(t); }, []);

    const { isLoaded, loadError } = useLoadScript({
        googleMapsApiKey: process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "",
        libraries: libraries as any,
        version: "weekly"
    });

    const fetchNewSuggestions = async (input: string) => {
        setInputValue(input);
        // typing after a pick means a different address: clear what the old pick filled in
        if (selected && input !== selected) {
            setSelected("");
            setAddressDetails({ street: "", city: "", state: "", zip: "" });
        }
        const my = ++reqId.current;
        if (!input || input.length < 3 || manualOnly || !window.google) {
            setSuggestions([]); setOpen(false);
            return;
        }
        try {
            const { AutocompleteSuggestion } = await window.google.maps.importLibrary("places") as any;
            const response = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
                input,
                includedRegionCodes: ["us"]
            });
            if (my !== reqId.current) return;          // a newer keystroke (or a pick) has happened since
            setSuggestions(response.suggestions || []);
            setOpen(true);
        } catch (err) {
            console.error("V3 Maps Native Error:", err);
        }
    };

    const enterManually = () => {
        reqId.current++; setOpen(false); setSuggestions([]); setSelected("");
        setAddressDetails({ street: "", city: "", state: "", zip: "" });
    };

    const handleSelect = async (placeId: string, description: string) => {
        reqId.current++;                               // drop any suggestion response still in flight
        setOpen(false);
        setSuggestions([]);
        
        try {
            const { Place } = await window.google.maps.importLibrary("places") as any;
            const place = new Place({ id: placeId });
            await place.fetchFields({ fields: ["addressComponents"] });
            
            let city = "";
            let state = "";
            let streetNumber = "";
            let route = "";
            let zip = "";

            place.addressComponents?.forEach((component: any) => {
                const types = component.types;
                if (types.includes("locality")) city = component.longText;
                if (types.includes("administrative_area_level_1")) state = component.shortText;
                if (types.includes("street_number")) streetNumber = component.longText;
                if (types.includes("route")) route = component.longText;
                if (types.includes("postal_code")) zip = component.longText;
            });

            const street = `${streetNumber} ${route}`.trim() || description.split(',')[0];
            // the box shows the street line only, so what is sent is always exactly what the customer sees
            setInputValue(street);
            setSelected(street);
            setAddressDetails({ street, city, state, zip });

        } catch (error) {
            console.error("V3 Geocoding Parsing Error: ", error);
        }
    };

    const confirmAddress = async (e: React.FormEvent) => {
        e.preventDefault();
        
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            setErrorMessage("Please enter a valid email.");
            setStatus("error");
            return;
        }

        const street = inputValue.trim();
        if (!/^\d+\s+\S+/.test(street)) {
            setErrorMessage("Please enter a street address with a house number (or pick one from the list).");
            setStatus("error"); return;
        }
        if (!addressDetails.city.trim() || !/^[A-Za-z]{2}$/.test(addressDetails.state.trim()) || !/^\d{5}(-\d{4})?$/.test(addressDetails.zip.trim())) {
            setErrorMessage("Please check the city, 2-letter state and 5-digit ZIP.");
            setStatus("error"); return;
        }
        // phone is optional; if given it must be a US number (10 digits, an optional leading 1)
        const digits = phone.replace(/\D/g, "")
        const phone10 = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits
        if (phone.trim() && phone10.length !== 10) {
            setErrorMessage("Please enter a 10-digit US mobile number, or leave it blank.");
            setStatus("error"); return;
        }
        if (smsConsent && !phone10) {
            setErrorMessage("Add your mobile number to get texts, or untick the box.");
            setStatus("error"); return;
        }
        setErrorMessage("");
        setStatus("loading");
        
        try {
            const eventId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now())
            const response = await fetch("/api/klaviyo", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    email,
                    eventId,
                    source: "free-sample-claim",
                    firstName,
                    lastName,
                    address: street,                       // always the street the customer sees in the box
                    address2: unit.trim(),
                    city: addressDetails.city.trim(),
                    state: addressDetails.state.trim().toUpperCase(),
                    postalCode: addressDetails.zip.trim(),
                    addressPicked: !!selected,
                    phone: phone10 ? `+1${phone10}` : "",
                    smsConsent: !!(phone10 && smsConsent)
                })
            });

            if (!response.ok) throw new Error("Failed to update profile");
            
            setStatus("success");
            trackMeta("Lead", { content_name: "free_sample_claim" }, eventId);
            
            // Seamless Anti-Abuse Tracking Drop: Exactly 1 Year Expiration Native State Lock
            document.cookie = "wonderade_sample_claimed=true; max-age=31536000; path=/";
            
            // Completion redirects to the Step 3 Viral loop
            setTimeout(() => {
                router.push(`/share?email=${encodeURIComponent(email)}&name=${encodeURIComponent(firstName)}`);
            }, 1000);

        } catch (err) {
            setStatus("error");
            setErrorMessage("We could not save your shipping details. Please try again.");
        }
    };

    if (!isMounted) return null;

    const manualOnly = !!loadError || (!isLoaded && mapsTimedOut);   // no suggestions, the form still works
    // Loading state while the script mounts (briefly; after 6 s the form opens in manual mode)
    if (!isLoaded && !manualOnly) return <div className="p-8 text-center text-[#374191] font-mono animate-pulse">Loading the address form...</div>;

    return (
        <div className="flex flex-col border-4 border-[#374191] bg-white p-6 shadow-[12px_12px_0px_#374191] md:p-10 rounded-3xl w-full">
            <h2 className="mb-2 font-serif text-4xl text-[#374191]">{emailParam ? "Step 2: Shipping" : "Claim Your Free Sample"}</h2>
            <p className="mb-8 font-mono text-sm uppercase text-[#374191]/60 tracking-widest font-bold">
                Where should we send your sample?
            </p>

            <form onSubmit={confirmAddress} className="flex flex-col gap-4">
                
                {/* Email, only when the homepage form didn't already collect it */}
                {!emailParam && (
                    <div className="flex border-2 border-[#374191] bg-white shadow-[4px_4px_0px_#374191] rounded-xl overflow-hidden focus-within:-translate-y-0.5 transition-transform">
                        <input
                            required
                            type="email"
                            autoComplete="email"
                            placeholder="ENTER YOUR EMAIL"
                            aria-label="Email"
                            value={typedEmail}
                            onChange={(e) => setTypedEmail(e.target.value)}
                            className="w-full px-4 py-4 font-mono text-sm font-bold uppercase tracking-widest outline-none placeholder:text-[#374191]/40 text-[#374191]"
                        />
                    </div>
                )}

                {/* Names */}
                <div className="flex flex-col md:flex-row gap-4">
                    <div className="flex-1 flex border-2 border-[#374191] bg-white shadow-[4px_4px_0px_#374191] rounded-xl overflow-hidden focus-within:-translate-y-0.5 transition-transform">
                        <input
                            required
                            type="text"
                            placeholder="FIRST NAME"
                            value={firstName}
                            onChange={(e) => setFirstName(e.target.value)}
                            className="w-full px-4 py-4 font-mono text-sm font-bold uppercase tracking-widest outline-none placeholder:text-[#374191]/40 text-[#374191]"
                        />
                    </div>
                    <div className="flex-1 flex border-2 border-[#374191] bg-white shadow-[4px_4px_0px_#374191] rounded-xl overflow-hidden focus-within:-translate-y-0.5 transition-transform">
                        <input
                            required
                            type="text"
                            placeholder="LAST NAME"
                            value={lastName}
                            onChange={(e) => setLastName(e.target.value)}
                            className="w-full px-4 py-4 font-mono text-sm font-bold uppercase tracking-widest outline-none placeholder:text-[#374191]/40 text-[#374191]"
                        />
                    </div>
                </div>

                {/* Autocomplete Street Bounds */}
                <div className="relative z-50" ref={boxRef}>
                    <div className="flex border-2 border-[#374191] bg-white shadow-[4px_4px_0px_#374191] rounded-xl overflow-hidden focus-within:-translate-y-0.5 transition-transform items-center px-4">
                        <MapPin className="text-[#374191]/50 w-5 h-5 mr-2" />
                        <input
                            value={inputValue}
                            onChange={(e) => fetchNewSuggestions(e.target.value)}
                            onFocus={() => { if (suggestions.length && inputValue !== selected) setOpen(true) }}
                            onBlur={() => setTimeout(() => setOpen(false), 150)}
                            disabled={!isLoaded && !manualOnly}
                            autoComplete="off"
                            enterKeyHint="next"
                            placeholder={manualOnly ? "STREET ADDRESS" : "START TYPING ADDRESS..."}
                            className="w-full py-4 font-mono text-sm font-bold uppercase tracking-widest outline-none placeholder:text-[#374191]/40 text-[#374191] bg-transparent"
                        />
                    </div>
                    
                    {/* Autocomplete Suggestions Dropdown */}
                    {open && suggestions.length > 0 && (
                        <ul className="absolute top-full left-0 w-full mt-2 bg-white border-2 border-[#374191] rounded-xl shadow-[4px_4px_0px_#374191] max-h-72 overflow-y-auto">
                            {suggestions.map((suggest) => (
                                <li
                                    key={suggest.placePrediction.placeId}
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => handleSelect(suggest.placePrediction.placeId, suggest.placePrediction.text.text)}
                                    className="cursor-pointer px-4 py-3 font-mono text-xs uppercase font-bold text-[#374191] hover:bg-[#F8F2D0] border-b border-[#374191]/10 last:border-none transition-colors"
                                >
                                    {suggest.placePrediction.text.text}
                                </li>
                            ))}
                            <li
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={enterManually}
                                className="cursor-pointer px-4 py-3 font-mono text-xs uppercase font-bold text-[#374191]/70 bg-[#F8F2D0]/60 hover:bg-[#F8F2D0]"
                            >
                                My address isn&apos;t listed - enter it manually
                            </li>
                        </ul>
                    )}
                </div>

                {/* Apartment / unit */}
                <div className="flex border-2 border-[#374191] bg-white shadow-[4px_4px_0px_#374191] rounded-xl overflow-hidden">
                    <input
                        type="text"
                        placeholder="APT / UNIT (OPTIONAL)"
                        value={unit}
                        onChange={(e) => setUnit(e.target.value)}
                        autoComplete="address-line2"
                        className="w-full px-4 py-4 font-mono text-sm font-bold uppercase tracking-widest outline-none placeholder:text-[#374191]/40 text-[#374191]"
                    />
                </div>

                {/* Explicit Parsed Details Grid (Unlocks when validated) */}
                <div className={`grid grid-cols-2 gap-4 transition-all duration-300 ${addressDetails.city ? "opacity-100 max-h-[500px]" : "opacity-50 max-h-[250px]"}`}>
                     <div className="flex border-2 border-[#374191] bg-white shadow-[4px_4px_0px_#374191] rounded-xl overflow-hidden">
                        <input
                            required
                            autoComplete="address-level2"
                            type="text"
                            placeholder="CITY"
                            value={addressDetails.city}
                            onChange={(e) => setAddressDetails({...addressDetails, city: e.target.value})}
                            className="w-full px-4 py-4 font-mono text-sm font-bold uppercase tracking-widest outline-none placeholder:text-[#374191]/40 text-[#374191]"
                        />
                    </div>
                    <div className="flex gap-4">
                        <div className="flex-1 border-2 border-[#374191] bg-white shadow-[4px_4px_0px_#374191] rounded-xl overflow-hidden">
                            <input
                                required
                                autoComplete="address-level1"
                                type="text"
                                placeholder="ST"
                                value={addressDetails.state}
                                onChange={(e) => setAddressDetails({...addressDetails, state: e.target.value})}
                                maxLength={2}
                                className="w-full px-4 py-4 font-mono text-sm font-bold uppercase tracking-widest outline-none placeholder:text-[#374191]/40 text-[#374191] text-center"
                            />
                        </div>
                        <div className="flex-[2] border-2 border-[#374191] bg-white shadow-[4px_4px_0px_#374191] rounded-xl overflow-hidden">
                            <input
                                required
                                autoComplete="postal-code" inputMode="numeric"
                                type="text"
                                placeholder="ZIP"
                                value={addressDetails.zip}
                                onChange={(e) => setAddressDetails({...addressDetails, zip: e.target.value})}
                                className="w-full px-4 py-4 font-mono text-sm font-bold uppercase tracking-widest outline-none placeholder:text-[#374191]/40 text-[#374191]"
                            />
                        </div>
                    </div>
                </div>

                {/* Mobile number + SMS consent (both optional) */}
                <div className="flex border-2 border-[#374191] bg-white shadow-[4px_4px_0px_#374191] rounded-xl overflow-hidden focus-within:-translate-y-0.5 transition-transform items-center px-4">
                    <Phone className="text-[#374191]/50 w-5 h-5 mr-2" />
                    <input
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel-national"
                        placeholder="MOBILE NUMBER (OPTIONAL)"
                        aria-label="Mobile number (optional)"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="w-full py-4 font-mono text-sm font-bold uppercase tracking-widest outline-none placeholder:text-[#374191]/40 text-[#374191] bg-transparent"
                    />
                </div>
                <label className="flex items-start gap-3 cursor-pointer select-none">
                    <input
                        type="checkbox"
                        checked={smsConsent}
                        onChange={(e) => setSmsConsent(e.target.checked)}
                        className="mt-0.5 h-5 w-5 shrink-0 accent-[#374191]"
                    />
                    <span className="font-mono text-[11px] leading-snug text-[#374191]/80">
                        Text me Wonderade updates and offers at this number. Msg frequency varies. Msg &amp; data rates may apply.
                        Reply STOP to opt out, HELP for help. Consent is not a condition of purchase.{" "}
                        <Link href="/sms-terms" className="underline">SMS Terms</Link> &amp;{" "}
                        <Link href="/privacy" className="underline">Privacy Policy</Link>.
                    </span>
                </label>

                <button 
                    type="submit"
                    disabled={status === "loading" || status === "success"}
                    className="mt-6 border-2 border-[#374191] bg-[#F57D14] shadow-[4px_4px_0px_#374191] px-6 py-4 rounded-xl font-mono text-lg font-bold uppercase tracking-widest text-[#374191] transition-colors hover:bg-[#F36318] hover:text-white disabled:opacity-80 flex items-center justify-center active:translate-y-[2px] active:shadow-[2px_2px_0px_#374191]"
                >
                    {status === "loading" ? (
                        <span className="animate-spin h-5 w-5 border-2 border-[#374191] border-t-transparent rounded-full"></span>
                    ) : status === "success" ? (
                        "SAMPLE CLAIMED!"
                    ) : (
                        "CONFIRM ADDRESS"
                    )}
                </button>

                {errorMessage && (
                    <p className="text-center font-mono text-sm uppercase tracking-wider text-red-500 font-bold animate-pulse mt-2">
                        {errorMessage}
                    </p>
                )}
            </form>
            <p className="mt-2 font-mono text-[10px] leading-snug text-[#374191]/60">By continuing you agree to get emails from Wonderade. Unsubscribe anytime.</p>
        </div>
    )
}
