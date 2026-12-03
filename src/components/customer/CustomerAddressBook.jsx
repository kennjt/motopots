import { useState } from "react";
import { emptyAddress, formatAddress } from "../../data/addressStorage";
import {
  makeCustomerAddress,
  parseCustomerDeliveryAddress,
  saveCustomerDeliveryAddress,
} from "../../data/customerAddressService";
import {
  DELIVERY_MUNICIPALITIES,
  DELIVERY_PROVINCE,
  DELIVERY_REGION,
  getMunicipality,
  isSupportedDeliveryAddress,
} from "../../data/deliveryLocations";
import { showError, showSuccess } from "../../utils/swal";
import { useCustomerAuth } from "../../auth/customerAuthContext";

const inputClass = "mt-1.5 w-full rounded-lg border border-white/10 bg-[#22222B] px-3 py-2.5 text-sm text-[#F5F5F5] outline-none focus:border-[#E63946]";
const fixedLocation = {
  regionCode: DELIVERY_REGION.code,
  region: DELIVERY_REGION.name,
  provinceCode: DELIVERY_PROVINCE.code,
  province: DELIVERY_PROVINCE.name,
};

function AddressForm({ draft, setDraft, onCancel, onSave, saving, error }) {
  const municipality = getMunicipality(draft.cityCode);
  const update = (event) => {
    const { name, value, type, checked } = event.target;
    setDraft((current) => ({
      ...current,
      [name]: type === "checkbox" ? checked : value,
      ...(name === "cityCode" ? { city: getMunicipality(value)?.name || "", barangayCode: "", barangay: "" } : {}),
      ...fixedLocation,
    }));
  };

  return (
    <form onSubmit={onSave} className="mt-4 space-y-3 rounded-lg border border-white/10 bg-[#22222B]/60 p-4">
      <h3 className="m-0 font-bold text-[#F5F5F5]">{draft.id ? "Edit Address" : "Add Address"}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-bold text-[#A1A1AA]">Region<input value={DELIVERY_REGION.displayName} readOnly className={inputClass} /></label>
        <label className="text-xs font-bold text-[#A1A1AA]">Province<input value={DELIVERY_PROVINCE.name} readOnly className={inputClass} /></label>
        <label className="text-xs font-bold text-[#F5F5F5]">Municipality/City<select name="cityCode" value={draft.cityCode} onChange={update} required className={inputClass}><option value="">Select municipality</option>{DELIVERY_MUNICIPALITIES.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}</select></label>
        <label className="text-xs font-bold text-[#F5F5F5]">Barangay<select name="barangayCode" value={draft.barangayCode} onChange={(event) => { const selected = municipality?.barangays.find((item) => item.code === event.target.value); setDraft((current) => ({ ...current, barangayCode: selected?.code || "", barangay: selected?.name || "" })); }} required disabled={!municipality} className={inputClass}><option value="">Select barangay</option>{(municipality?.barangays || []).map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}</select></label>
        {[['houseNumber', 'House/Building Number', true], ['street', 'Street', true], ['subdivision', 'Subdivision/Village', false], ['landmark', 'Landmark', false], ['postalCode', 'Postal Code', false]].map(([name, label, required]) => <label key={name} className="text-xs font-bold text-[#F5F5F5]">{label}{!required && <span className="ml-1 font-normal text-[#A1A1AA]">(optional)</span>}<input name={name} value={draft[name]} onChange={update} required={required} className={inputClass} /></label>)}
        <label className="text-xs font-bold text-[#F5F5F5]">Address Label<select name="label" value={draft.label} onChange={update} required className={inputClass}><option>Home</option><option>Work</option><option>Other</option></select></label>
      </div>
      {error && <p role="alert" className="m-0 text-sm font-semibold text-rose-300">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" onClick={onCancel} className="rounded-lg border border-white/10 px-3 py-2 text-sm font-bold text-[#D1D1D6]">Cancel</button><button type="submit" disabled={saving} className="rounded-lg bg-[#E63946] px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{saving ? "Saving..." : "Save Address"}</button></div>
    </form>
  );
}

export default function CustomerAddressBook() {
  const { customer, refreshCustomer } = useCustomerAuth();
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [expectedDeliveryAddress, setExpectedDeliveryAddress] = useState(null);
  const address = makeCustomerAddress(customer?.delivery_address);
  const legacyAddress = parseCustomerDeliveryAddress(customer?.delivery_address).legacyText;

  const begin = (current = null) => {
    setError("");
    setExpectedDeliveryAddress(customer?.delivery_address ?? null);
    setDraft({ ...emptyAddress, ...current, ...fixedLocation });
  };

  const save = async (event) => {
    event.preventDefault();
    if (!draft || saving) return;
    const candidate = { ...draft, isPsgcVerified: true };
    if (!isSupportedDeliveryAddress(candidate)) {
      setError("Select a supported municipality and barangay, then complete the required address fields.");
      return;
    }

    setSaving(true);
    try {
      await saveCustomerDeliveryAddress(candidate, expectedDeliveryAddress);
      await refreshCustomer();
      setDraft(null);
      setExpectedDeliveryAddress(null);
      showSuccess(draft.id ? "Address updated" : "Address added");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The address could not be saved.");
      showError("Address could not be saved", "Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const verified = address ? isSupportedDeliveryAddress(address) : false;

  return (
    <section className="mt-7 border-t border-white/10 pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="m-0 text-lg font-bold text-[#F5F5F5]">Saved Address</h2><p className="mb-0 mt-1 text-sm text-[#A1A1AA]">Manage the delivery address used by checkout.</p></div>{!draft && <button type="button" onClick={() => begin(address)} className="rounded-lg bg-[#E63946] px-3 py-2 text-sm font-bold text-white">{address ? "Edit Address" : "Add Address"}</button>}</div>
      {legacyAddress && !address && <p className="mt-4 rounded-lg border border-yellow-400/30 bg-yellow-500/10 p-3 text-sm text-yellow-100">Existing legacy address preserved: {legacyAddress}. It remains unchanged until you save a verified structured address.</p>}
      {!address && !legacyAddress && !draft && <p className="mt-4 rounded-lg border border-dashed border-white/15 p-4 text-sm text-[#A1A1AA]">No saved address yet.</p>}
      {address && !draft && <article className="mt-4 rounded-lg border border-white/10 bg-[#22222B]/60 p-4"><div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-[#E63946] px-2 py-1 text-[10px] font-extrabold uppercase text-white">{address.label}</span><span className={`rounded-full border px-2 py-1 text-[10px] font-extrabold uppercase ${verified ? "border-emerald-400/50 text-emerald-300" : "border-yellow-400/50 text-yellow-300"}`}>{verified ? "Verified" : "Unverified"}</span></div><p className="mb-0 mt-2 text-sm leading-relaxed text-[#D1D1D6]">{formatAddress(address)}</p>{(address.subdivision || address.landmark) && <p className="mb-0 mt-2 text-xs text-[#A1A1AA]">{[address.subdivision, address.landmark && `Landmark: ${address.landmark}`].filter(Boolean).join(" · ")}</p>}</article>}
      {draft && <AddressForm draft={draft} setDraft={setDraft} onCancel={() => { setDraft(null); setError(""); setExpectedDeliveryAddress(null); }} onSave={save} saving={saving} error={error} />}
    </section>
  );
}
