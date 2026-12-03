[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)] [string]$ConnectionString,
    [Parameter(Mandatory = $true)] [Guid]$CustomerId,
    [Parameter(Mandatory = $true)] [Guid]$AuthUserId,
    [Parameter(Mandatory = $true)] [AllowEmptyString()] [string]$ExpectedDeliveryAddress,
    [Parameter(Mandatory = $true)] [switch]$ConfirmDisposableDatabase,
    [string]$PsqlPath = "psql",
    [ValidateRange(3, 60)] [int]$HoldSeconds = 10,
    [ValidateRange(1, 120)] [int]$ConnectionStartupTimeoutSeconds = 15,
    [ValidateRange(1, 120)] [int]$CoordinationTimeoutSeconds = 15,
    [ValidateRange(1, 180)] [int]$SessionATimeoutSeconds = 75,
    [ValidateRange(1, 180)] [int]$SessionBTimeoutSeconds = 45,
    [ValidateRange(1, 120)] [int]$CleanupTimeoutSeconds = 30
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Get-ConnectionTarget {
    param([Parameter(Mandatory = $true)][string]$Value)
    if ($Value -match '^(?:postgres(?:ql)?):\/\/') {
        $uri = [Uri]$Value
        $database = $uri.AbsolutePath.TrimStart('/')
        if ([string]::IsNullOrWhiteSpace($database)) { $database = '<default>' }
        return "{0}:{1}/{2}" -f $uri.Host, $uri.Port, $database
    }
    $hostMatch = [Regex]::Match($Value, '(?i)(?:^|\s)host=(?:"(?<host>[^"]+)"|(?<host>\S+))')
    $portMatch = [Regex]::Match($Value, '(?i)(?:^|\s)port=(?:"(?<port>[^"]+)"|(?<port>\S+))')
    $databaseMatch = [Regex]::Match($Value, '(?i)(?:^|\s)(?:dbname|database)=(?:"(?<database>[^"]+)"|(?<database>\S+))')
    $host = if ($hostMatch.Success) { $hostMatch.Groups['host'].Value } else { '<unknown-host>' }
    $port = if ($portMatch.Success) { $portMatch.Groups['port'].Value } else { '<default-port>' }
    $database = if ($databaseMatch.Success) { $databaseMatch.Groups['database'].Value } else { '<default>' }
    return "{0}:{1}/{2}" -f $host, $port, $database
}

function Get-ConnectionHost {
    param([Parameter(Mandatory = $true)][string]$Value)
    if ($Value -match '^(?:postgres(?:ql)?):\/\/') { return ([Uri]$Value).Host.ToLowerInvariant() }
    $hostMatch = [Regex]::Match($Value, '(?i)(?:^|\s)host=(?:"(?<host>[^"]+)"|(?<host>\S+))')
    if ($hostMatch.Success) { return $hostMatch.Groups['host'].Value.Trim('[]').ToLowerInvariant() }
    return $null
}

if (-not $ConfirmDisposableDatabase) {
    throw "Pass -ConfirmDisposableDatabase only when the resolved target is a disposable local database."
}
$resolvedTarget = Get-ConnectionTarget -Value $ConnectionString
Write-Output "Resolved database target: $resolvedTarget"
Write-Output "Confirmation: disposable database explicitly confirmed."
$connectionHost = Get-ConnectionHost -Value $ConnectionString
if ($ConnectionString -match '(?i)supabase(?:\.co|\.com|\.in)?' -or $connectionHost -notin @('localhost', '127.0.0.1', '::1')) {
    throw "Only local PostgreSQL targets are accepted; Supabase and other remote targets are rejected."
}

function New-PsqlProcess {
    param(
        [Parameter(Mandatory = $true)][string]$ScriptPath,
        [Parameter(Mandatory = $true)][string]$OutputPath,
        [Parameter(Mandatory = $true)][hashtable]$Variables
    )
    $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
    $startInfo.FileName = $PsqlPath
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardOutput = $false
    $startInfo.RedirectStandardError = $true
    $startInfo.ArgumentList.Add('-X')
    $startInfo.ArgumentList.Add('-q')
    $startInfo.ArgumentList.Add('-At')
    $startInfo.ArgumentList.Add('-o')
    $startInfo.ArgumentList.Add($OutputPath)
    $startInfo.ArgumentList.Add($ConnectionString)
    $startInfo.ArgumentList.Add('-v')
    $startInfo.ArgumentList.Add('ON_ERROR_STOP=1')
    foreach ($entry in $Variables.GetEnumerator()) {
        $startInfo.ArgumentList.Add('-v')
        $startInfo.ArgumentList.Add('{0}={1}' -f $entry.Key, $entry.Value)
    }
    $startInfo.ArgumentList.Add('-f')
    $startInfo.ArgumentList.Add($ScriptPath)
    $process = [System.Diagnostics.Process]::new()
    $process.StartInfo = $startInfo
    [void]$process.Start()
    return [pscustomobject]@{
        Process = $process
        ErrorTask = $process.StandardError.ReadToEndAsync()
        OutputPath = $OutputPath
    }
}

function Stop-PsqlProcess {
    param([pscustomobject]$Session)
    if ($null -ne $Session -and $null -ne $Session.Process) {
        $exited = $false
        try {
            $exited = $Session.Process.HasExited
            if (-not $exited) {
                $Session.Process.Kill($true)
                $exited = $Session.Process.WaitForExit(5000)
            }
        }
        catch { Write-Warning "Could not terminate psql cleanly: $($_.Exception.Message)" }
        if (-not $exited) {
            Write-Warning "psql child process did not exit after termination was requested."
        }
        else {
            $Session.Process.Dispose()
            $Session.Process = $null
        }
    }
}

function Complete-PsqlProcess {
    param(
        [Parameter(Mandatory = $true)][pscustomobject]$Session,
        [Parameter(Mandatory = $true)][int]$TimeoutSeconds,
        [Parameter(Mandatory = $true)][string]$SessionName
    )
    if (-not $Session.Process.WaitForExit($TimeoutSeconds * 1000)) {
        Stop-PsqlProcess -Session $Session
        throw "$SessionName exceeded its $TimeoutSeconds-second timeout."
    }
    try {
        $output = if (Test-Path -LiteralPath $Session.OutputPath) { [System.IO.File]::ReadAllText($Session.OutputPath) } else { "" }
        $errorOutput = $Session.ErrorTask.GetAwaiter().GetResult()
        return [pscustomobject]@{ ExitCode = $Session.Process.ExitCode; Output = $output; ErrorOutput = $errorOutput }
    }
    finally {
        if ($null -ne $Session.Process) {
            if ($Session.Process.HasExited) {
                $Session.Process.Dispose()
                $Session.Process = $null
            }
            else {
                Write-Warning "$SessionName returned without a confirmed process exit."
            }
        }
    }
}

function Get-SingleBooleanResult {
    param([Parameter(Mandatory = $true)][string]$Output, [Parameter(Mandatory = $true)][string]$SessionName)
    $results = @($Output -split "\r?\n" | Where-Object { $_ -eq 't' -or $_ -eq 'f' })
    if ($results.Count -ne 1) { throw "$SessionName did not return exactly one boolean result." }
    return $results[0] -eq 't'
}

function Get-SinglePid {
    param([Parameter(Mandatory = $true)][string]$Output, [Parameter(Mandatory = $true)][string]$SessionName)
    $pids = @($Output -split "\r?\n" | Where-Object { $_ -match '^\d+$' })
    if ($pids.Count -ne 1) { throw "$SessionName did not return exactly one backend PID." }
    return [int]$pids[0]
}

$tempDirectory = Join-Path ([System.IO.Path]::GetTempPath()) ('motopots-address-concurrency-' + [Guid]::NewGuid())
$sessionASql = Join-Path $tempDirectory 'session-a.sql'
$sessionBSql = Join-Path $tempDirectory 'session-b.sql'
$snapshotSql = Join-Path $tempDirectory 'snapshot.sql'
$blockingSql = Join-Path $tempDirectory 'blocking.sql'
$finalStateSql = Join-Path $tempDirectory 'final-state.sql'
$cleanupSql = Join-Path $tempDirectory 'cleanup.sql'
$sessionAOutput = Join-Path $tempDirectory 'session-a.out'
$sessionBOutput = Join-Path $tempDirectory 'session-b.out'
$snapshotOutput = Join-Path $tempDirectory 'snapshot.out'
$sessionA = $null
$sessionB = $null
$originalAddress = $null
$originalIsNull = $false
$snapshotCaptured = $false
$addressA = '{"houseNumber":"A","street":"Concurrent Test Street"}'
$addressB = '{"houseNumber":"B","street":"Concurrent Test Street"}'

try {
    New-Item -ItemType Directory -Path $tempDirectory -Force | Out-Null
    [System.IO.File]::WriteAllText($snapshotSql, @"
\set ON_ERROR_STOP on
set role service_role;
select json_build_object('row_count', count(*), 'is_null', coalesce(bool_and(delivery_address is null), false), 'value', max(delivery_address))::text
from public.customer
where customer_id = :'customer_id'::uuid and auth_user_id = :'auth_user_id'::uuid;
"@)
    [System.IO.File]::WriteAllText($sessionASql, @"
\set ON_ERROR_STOP on
set role service_role;
begin;
select pg_backend_pid();
select public.update_customer_delivery_address_atomic(:'customer_id'::uuid, :'auth_user_id'::uuid, :'expected_delivery_address'::text, :'address_a'::text);
select pg_sleep(:hold_seconds);
commit;
"@)
    [System.IO.File]::WriteAllText($sessionBSql, @"
\set ON_ERROR_STOP on
set role service_role;
set statement_timeout = '30000ms';
begin;
select pg_backend_pid();
select public.update_customer_delivery_address_atomic(:'customer_id'::uuid, :'auth_user_id'::uuid, :'expected_delivery_address'::text, :'address_b'::text);
commit;
"@)
    [System.IO.File]::WriteAllText($blockingSql, @"
\set ON_ERROR_STOP on
set role service_role;
select exists (
  select 1
    from pg_stat_activity blocked
    join pg_stat_activity blocking
      on blocking.pid = any(pg_blocking_pids(blocked.pid))
    join pg_locks waiting_lock
      on waiting_lock.pid = blocked.pid
     and not waiting_lock.granted
    join pg_locks blocking_lock
      on blocking_lock.pid = blocking.pid
     and blocking_lock.granted
     and blocking_lock.locktype = waiting_lock.locktype
     and (
       (waiting_lock.locktype = 'transactionid'
        and blocking_lock.transactionid = waiting_lock.transactionid)
       or
       (waiting_lock.locktype in ('relation', 'tuple')
        and waiting_lock.relation = 'public.customer'::regclass
        and blocking_lock.relation = waiting_lock.relation
        and blocking_lock.page is not distinct from waiting_lock.page
        and blocking_lock.tuple is not distinct from waiting_lock.tuple)
     )
   where blocked.pid = :'blocked_pid'::integer
     and blocking.pid = :'blocking_pid'::integer
     and blocked.wait_event_type = 'Lock'
     and blocked.query ilike '%update_customer_delivery_address_atomic%'
     and blocking.xact_start is not null
);
"@)
    [System.IO.File]::WriteAllText($finalStateSql, @"
\set ON_ERROR_STOP on
set role service_role;
select json_build_object(
  'row_count', count(*),
  'is_null', coalesce(bool_or(delivery_address is null), false),
  'matches_winner', coalesce(bool_and(delivery_address is not distinct from :'address_a'::text), false),
  'matches_loser', coalesce(bool_or(delivery_address is not distinct from :'address_b'::text), false)
)::text
from public.customer
where customer_id = :'customer_id'::uuid
  and auth_user_id = :'auth_user_id'::uuid;
"@)
    [System.IO.File]::WriteAllText($cleanupSql, @"
\set ON_ERROR_STOP on
set role service_role;
begin;
do $$
declare
  current_value text;
  original_value text := case when :original_is_null then null else :'original_value'::text end;
  affected_rows integer;
begin
  select delivery_address into current_value from public.customer where customer_id = :'customer_id'::uuid and auth_user_id = :'auth_user_id'::uuid for update;
  if not found then raise exception 'cleanup fixture row was not found'; end if;
  if current_value is distinct from :'address_a'::text and current_value is distinct from :'address_b'::text and current_value is distinct from original_value then raise exception 'cleanup refused to overwrite an unexpected third-party value'; end if;
  update public.customer
     set delivery_address = original_value
   where customer_id = :'customer_id'::uuid
     and auth_user_id = :'auth_user_id'::uuid
     and (delivery_address is not distinct from :'address_a'::text or delivery_address is not distinct from :'address_b'::text);
  get diagnostics affected_rows = row_count;
  if affected_rows <> 1 then raise exception 'cleanup affected % rows', affected_rows; end if;
  select delivery_address into current_value from public.customer where customer_id = :'customer_id'::uuid and auth_user_id = :'auth_user_id'::uuid;
  if current_value is distinct from original_value then raise exception 'cleanup verification failed'; end if;
end;
$$;
commit;
"@)

    $baseVariables = @{ customer_id = $CustomerId.ToString(); auth_user_id = $AuthUserId.ToString(); expected_delivery_address = $ExpectedDeliveryAddress; hold_seconds = $HoldSeconds.ToString() }
    $snapshot = New-PsqlProcess -ScriptPath $snapshotSql -OutputPath $snapshotOutput -Variables $baseVariables
    $snapshotResult = Complete-PsqlProcess -Session $snapshot -TimeoutSeconds $ConnectionStartupTimeoutSeconds -SessionName 'Fixture snapshot'
    if ($snapshotResult.ExitCode -ne 0) { throw "Fixture snapshot failed: $($snapshotResult.ErrorOutput)" }
    $snapshotRows = @($snapshotResult.Output -split "\r?\n" | Where-Object { $_.Trim() -ne '' })
    if ($snapshotRows.Count -ne 1) { throw 'Fixture snapshot did not return exactly one row.' }
    $snapshotData = $snapshotRows[0] | ConvertFrom-Json
    if ([int]$snapshotData.row_count -ne 1) { throw 'Fixture snapshot did not identify exactly one customer row.' }
    $originalAddress = $snapshotData.value
    $originalIsNull = [bool]$snapshotData.is_null
    $snapshotCaptured = $true

    $aVariables = $baseVariables.Clone(); $aVariables.address_a = $addressA
    $sessionA = New-PsqlProcess -ScriptPath $sessionASql -OutputPath $sessionAOutput -Variables $aVariables
    $aPidDeadline = (Get-Date).AddSeconds($ConnectionStartupTimeoutSeconds)
    do {
        if ($sessionA.Process.HasExited) { throw 'Session A exited during connection startup.' }
        Start-Sleep -Milliseconds 100
        $aPidOutput = if (Test-Path -LiteralPath $sessionAOutput) { [System.IO.File]::ReadAllText($sessionAOutput) } else { '' }
    } while ($aPidOutput -notmatch '(?m)^\d+$' -and (Get-Date) -lt $aPidDeadline)
    $aPid = Get-SinglePid -Output $aPidOutput -SessionName 'Session A'

    $trueDeadline = (Get-Date).AddSeconds($CoordinationTimeoutSeconds)
    while ($aPidOutput -notmatch '(?m)^t$' -and (Get-Date) -lt $trueDeadline) {
        if ($sessionA.Process.HasExited) { throw 'Session A exited before returning true.' }
        Start-Sleep -Milliseconds 100
        $aPidOutput = [System.IO.File]::ReadAllText($sessionAOutput)
    }
    if ($aPidOutput -notmatch '(?m)^t$') { throw 'Session A did not successfully update before coordination timeout.' }

    $bVariables = $baseVariables.Clone(); $bVariables.address_b = $addressB
    $sessionB = New-PsqlProcess -ScriptPath $sessionBSql -OutputPath $sessionBOutput -Variables $bVariables
    $bPidDeadline = (Get-Date).AddSeconds($ConnectionStartupTimeoutSeconds)
    $bPidOutput = ''
    do {
        if ($sessionB.Process.HasExited) { throw 'Session B exited during connection startup.' }
        Start-Sleep -Milliseconds 100
        $bPidOutput = if (Test-Path -LiteralPath $sessionBOutput) { [System.IO.File]::ReadAllText($sessionBOutput) } else { '' }
    } while ($bPidOutput -notmatch '(?m)^\d+$' -and (Get-Date) -lt $bPidDeadline)
    $bPid = Get-SinglePid -Output $bPidOutput -SessionName 'Session B'

    $blockingVariables = @{ blocking_pid = $aPid.ToString(); blocked_pid = $bPid.ToString() }
    $blockingDeadline = (Get-Date).AddSeconds($CoordinationTimeoutSeconds)
    $blockingConfirmed = $false
    while ((Get-Date) -lt $blockingDeadline) {
        $observerOutput = Join-Path $tempDirectory ('blocking-' + [Guid]::NewGuid() + '.out')
        $observer = New-PsqlProcess -ScriptPath $blockingSql -OutputPath $observerOutput -Variables $blockingVariables
        try {
            $observerResult = Complete-PsqlProcess -Session $observer -TimeoutSeconds $ConnectionStartupTimeoutSeconds -SessionName 'Lock observer'
            if ($observerResult.ExitCode -eq 0 -and @($observerResult.Output -split "\r?\n" | Where-Object { $_ -eq 't' }).Count -eq 1) { $blockingConfirmed = $true; break }
        }
        finally {
            Stop-PsqlProcess -Session $observer
            if (Test-Path -LiteralPath $observerOutput) { Remove-Item -LiteralPath $observerOutput -Force }
        }
        Start-Sleep -Milliseconds 100
    }
    if (-not $blockingConfirmed) { throw 'Session B was not observed waiting on Session A before release.' }

    $resultA = Complete-PsqlProcess -Session $sessionA -TimeoutSeconds $SessionATimeoutSeconds -SessionName 'Session A'
    $resultB = Complete-PsqlProcess -Session $sessionB -TimeoutSeconds $SessionBTimeoutSeconds -SessionName 'Session B'
    $aSucceeded = Get-SingleBooleanResult -Output $resultA.Output -SessionName 'Session A'
    $bSucceeded = Get-SingleBooleanResult -Output $resultB.Output -SessionName 'Session B'
    if ($resultA.ExitCode -ne 0 -or $resultB.ExitCode -ne 0) { throw "A psql session failed. A=$($resultA.ErrorOutput) B=$($resultB.ErrorOutput)" }
    if (-not ($aSucceeded -xor $bSucceeded) -or -not $aSucceeded -or $bSucceeded) { throw 'Expected Session A=true and Session B=false.' }

    $finalStateVariables = $baseVariables.Clone(); $finalStateVariables.address_a = $addressA; $finalStateVariables.address_b = $addressB
    $finalState = New-PsqlProcess -ScriptPath $finalStateSql -OutputPath (Join-Path $tempDirectory 'final-state.out') -Variables $finalStateVariables
    $finalStateResult = Complete-PsqlProcess -Session $finalState -TimeoutSeconds $ConnectionStartupTimeoutSeconds -SessionName 'Final-state verification'
    if ($finalStateResult.ExitCode -ne 0) { throw 'Final-state verification query failed.' }
    $finalStateRows = @($finalStateResult.Output -split "\r?\n" | Where-Object { $_.Trim() -ne '' })
    if ($finalStateRows.Count -ne 1) { throw 'Final-state verification did not return exactly one result.' }
    $finalStateData = $finalStateRows[0] | ConvertFrom-Json
    if ([int]$finalStateData.row_count -ne 1) { throw 'Final-state verification found an unexpected customer row count.' }
    if ([bool]$finalStateData.is_null) { throw 'Final-state verification found a NULL delivery address.' }
    if ([bool]$finalStateData.matches_loser) { throw 'Final-state verification found the losing address persisted.' }
    if (-not [bool]$finalStateData.matches_winner) { throw 'Final-state verification found an unexpected delivery address.' }

    Write-Output 'PASS: Session B was observed blocked by Session A; exactly one update succeeded.'
}
finally {
    Stop-PsqlProcess -Session $sessionB
    Stop-PsqlProcess -Session $sessionA
    if ($snapshotCaptured) {
        try {
            $cleanupVariables = @{ customer_id = $CustomerId.ToString(); auth_user_id = $AuthUserId.ToString(); original_value = if ($originalIsNull) { '' } else { [string]$originalAddress }; original_is_null = $originalIsNull.ToString().ToLowerInvariant(); address_a = $addressA; address_b = $addressB }
            $cleanup = New-PsqlProcess -ScriptPath $cleanupSql -OutputPath (Join-Path $tempDirectory 'cleanup.out') -Variables $cleanupVariables
            $cleanupResult = Complete-PsqlProcess -Session $cleanup -TimeoutSeconds $CleanupTimeoutSeconds -SessionName 'Cleanup'
            if ($cleanupResult.ExitCode -ne 0) { Write-Warning "Cleanup failed: $($cleanupResult.ErrorOutput)" }
        }
        catch { Write-Warning "Cleanup failed; restore the disposable fixture manually: $($_.Exception.Message)" }
    }
    if (Test-Path -LiteralPath $tempDirectory) { Remove-Item -LiteralPath $tempDirectory -Recurse -Force }
}
