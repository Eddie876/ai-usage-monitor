#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <appmodel.h>
#include <wincrypt.h>

#include <cstdio>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <cwchar>
#include <string>
#include <vector>

namespace {
constexpr DWORD fixtureLifetimeMs = 60'000;
constexpr DWORD stdoutLimit = 256 * 1024;
constexpr DWORD stderrLimit = 64 * 1024;
constexpr int setupFailed = 90;
constexpr int timedOut = 91;
constexpr int ownerStopped = 92;
constexpr int outputExceeded = 93;
constexpr int pipeFailed = 94;
constexpr int fixtureFailed = 95;

class Handle {
public:
    HANDLE value = nullptr;
    Handle() = default;
    explicit Handle(HANDLE handle) : value(handle) {}
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
    ~Handle() { close(); }
    explicit operator bool() const { return value && value != INVALID_HANDLE_VALUE; }
    void close() {
        if (*this) CloseHandle(value);
        value = nullptr;
    }
};

struct Attributes {
    std::vector<unsigned char> buffer;
    LPPROC_THREAD_ATTRIBUTE_LIST value = nullptr;
    bool initialize() {
        SIZE_T size = 0;
        InitializeProcThreadAttributeList(nullptr, 2, 0, &size);
        if (!size) return false;
        buffer.resize(size);
        auto list = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(buffer.data());
        if (!InitializeProcThreadAttributeList(list, 2, 0, &size)) return false;
        value = list;
        return true;
    }
    ~Attributes() { if (value) DeleteProcThreadAttributeList(value); }
};

struct PipeCopy {
    HANDLE input;
    HANDLE output;
    HANDLE failed;
    DWORD limit;
    volatile LONG* failure;
};

void signalFailure(const PipeCopy& pipe, LONG code) {
    InterlockedCompareExchange(pipe.failure, code, 0);
    SetEvent(pipe.failed);
}

bool writeAll(HANDLE output, const char* data, DWORD size) {
    while (size) {
        DWORD written = 0;
        if (!WriteFile(output, data, size, &written, nullptr) || !written) return false;
        data += written;
        size -= written;
    }
    return true;
}

DWORD WINAPI copyPipe(void* context) {
    const auto& pipe = *static_cast<PipeCopy*>(context);
    DWORD total = 0;
    char buffer[4096];
    DWORD read = 0;
    while (ReadFile(pipe.input, buffer, sizeof(buffer), &read, nullptr) && read) {
        if (read > pipe.limit - total) {
            signalFailure(pipe, outputExceeded);
            return 0;
        }
        total += read;
        if (!writeAll(pipe.output, buffer, read)) {
            signalFailure(pipe, ownerStopped);
            break;
        }
    }
    return 0;
}

bool readExactly(HANDLE input, void* data, DWORD size) {
    auto* cursor = static_cast<char*>(data);
    while (size) {
        DWORD read = 0;
        if (!ReadFile(input, cursor, size, &read, nullptr) || !read) return false;
        cursor += read;
        size -= read;
    }
    return true;
}

// A little-endian length of zero closes only the provider's stdin. The worker's
// control pipe and its OS process handle both continue to guard the job.
DWORD WINAPI copyWorkerInput(void* context) {
    const auto& pipe = *static_cast<PipeCopy*>(context);
    Handle output(pipe.output);
    DWORD total = 0;
    std::uint32_t size = 0;
    char buffer[4096];
    while (readExactly(pipe.input, &size, sizeof(size))) {
        if (size == 0) {
            output.close();
            continue;
        }
        if (size > sizeof(buffer) || size > pipe.limit - total || !output) {
            signalFailure(pipe, pipeFailed);
            return 0;
        }
        if (!readExactly(pipe.input, buffer, size)) break;
        total += size;
        // The provider can close its own stdin before it exits. Keep watching the worker.
        if (!writeAll(output.value, buffer, size)) output.close();
    }
    signalFailure(pipe, ownerStopped);
    return 0;
}

bool makePipe(Handle& read, Handle& write) {
    SECURITY_ATTRIBUTES security{sizeof(security), nullptr, TRUE};
    return CreatePipe(&read.value, &write.value, &security, 0) != FALSE;
}

std::wstring executablePath() {
    wchar_t path[32768];
    const DWORD length = GetModuleFileNameW(nullptr, path, ARRAYSIZE(path));
    return length && length < ARRAYSIZE(path) ? std::wstring(path, length) : std::wstring{};
}

int locateCodex() {
    constexpr wchar_t family[] = L"OpenAI.Codex_2p2nqsd0c76g0";
    UINT32 count = 0, length = 0;
    if (GetPackagesByPackageFamily(family, &count, nullptr, &length, nullptr) != ERROR_INSUFFICIENT_BUFFER || !count || !length) return fixtureFailed;
    std::vector<PWSTR> names(count);
    std::vector<wchar_t> buffer(length);
    if (GetPackagesByPackageFamily(family, &count, names.data(), &length, buffer.data()) != ERROR_SUCCESS) return fixtureFailed;
    PWSTR newest = nullptr;
    UINT64 version = 0;
    for (UINT32 index = 0; index < count; ++index) {
        UINT32 bytes = 0;
        if (PackageIdFromFullName(names[index], 0, &bytes, nullptr) != ERROR_INSUFFICIENT_BUFFER || !bytes) continue;
        std::vector<BYTE> id(bytes);
        if (PackageIdFromFullName(names[index], 0, &bytes, id.data()) != ERROR_SUCCESS) continue;
        const auto package = reinterpret_cast<const PACKAGE_ID*>(id.data());
        if (!newest || package->version.Version > version) {
            newest = names[index];
            version = package->version.Version;
        }
    }
    if (!newest) return fixtureFailed;
    length = 0;
    if (GetPackagePathByFullName(newest, &length, nullptr) != ERROR_INSUFFICIENT_BUFFER || !length) return fixtureFailed;
    std::vector<wchar_t> path(length);
    if (GetPackagePathByFullName(newest, &length, path.data()) != ERROR_SUCCESS) return fixtureFailed;
    const auto executable = std::wstring(path.data()) + L"\\app\\resources\\codex.exe";
    const int bytes = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, executable.c_str(), -1, nullptr, 0, nullptr, nullptr);
    if (bytes <= 1) return fixtureFailed;
    std::vector<char> utf8(bytes);
    if (!WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, executable.c_str(), -1, utf8.data(), bytes, nullptr, nullptr)) return fixtureFailed;
    return writeAll(GetStdHandle(STD_OUTPUT_HANDLE), utf8.data(), static_cast<DWORD>(bytes - 1)) ? 0 : fixtureFailed;
}

int dpapiFixture() {
    BYTE sample[]{0x12, 0x34, 0x56, 0x78};
    DATA_BLOB input{sizeof(sample), sample}, encrypted{}, decoded{};
    if (!CryptProtectData(&input, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &encrypted)) return fixtureFailed;
    const auto success = CryptUnprotectData(&encrypted, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &decoded)
        && decoded.cbData == sizeof(sample) && std::memcmp(decoded.pbData, sample, sizeof(sample)) == 0;
    if (decoded.pbData) {
        SecureZeroMemory(decoded.pbData, decoded.cbData);
        LocalFree(decoded.pbData);
    }
    LocalFree(encrypted.pbData);
    if (!success) return fixtureFailed;
    std::puts("dpapi-ok");
    return 0;
}

int runFixture(const std::wstring& mode) {
    if (mode == L"echo") {
        char line[64];
        if (!std::fgets(line, sizeof(line), stdin)) return fixtureFailed;
        return std::fputs(line, stdout) < 0 ? fixtureFailed : 0;
    }
    if (mode == L"eof") {
        if (std::getchar() != EOF || !std::feof(stdin)) return fixtureFailed;
        std::puts("provider-stdin-closed");
        return 0;
    }
    if (mode == L"dpapi") return dpapiFixture();
    if (mode == L"stderr") {
        char block[4096];
        std::memset(block, 'x', sizeof(block));
        for (int i = 0; i < 32; ++i) {
            if (std::fwrite(block, 1, sizeof(block), stderr) != sizeof(block)) return fixtureFailed;
        }
        return fixtureFailed;
    }
    if (mode == L"leaf") {
        Sleep(fixtureLifetimeMs);
        return 0;
    }
    if (mode != L"tree") return fixtureFailed;
    const auto path = executablePath();
    auto command = L"\"" + path + L"\" --fixture leaf";
    STARTUPINFOW startup{sizeof(startup)};
    PROCESS_INFORMATION child{};
    if (path.empty() || !CreateProcessW(path.c_str(), command.data(), nullptr, nullptr, FALSE,
                                       CREATE_NO_WINDOW, nullptr, nullptr, &startup, &child)) return fixtureFailed;
    Handle process(child.hProcess), thread(child.hThread);
    std::printf("%lu %lu\n", GetCurrentProcessId(), child.dwProcessId);
    std::fflush(stdout);
    WaitForSingleObject(process.value, fixtureLifetimeMs);
    return 0;
}

int runContained(const std::wstring& path, const std::wstring& arguments, DWORD ownerPid, DWORD timeout) {
    Handle owner(OpenProcess(SYNCHRONIZE, FALSE, ownerPid));
    Handle job(CreateJobObjectW(nullptr, nullptr));
    Handle failed(CreateEventW(nullptr, TRUE, FALSE, nullptr));
    if (path.empty() || !owner || !job || !failed || WaitForSingleObject(owner.value, 0) != WAIT_TIMEOUT) return setupFailed;

    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!SetInformationJobObject(job.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) return setupFailed;

    Handle inputRead, inputWrite, outputRead, outputWrite, errorRead, errorWrite;
    if (!makePipe(inputRead, inputWrite) || !makePipe(outputRead, outputWrite) || !makePipe(errorRead, errorWrite)) return setupFailed;
    HANDLE childHandles[]{inputRead.value, outputWrite.value, errorWrite.value};
    Attributes attributes;
    if (!attributes.initialize() ||
        !UpdateProcThreadAttribute(attributes.value, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, childHandles, sizeof(childHandles), nullptr, nullptr) ||
        !UpdateProcThreadAttribute(attributes.value, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, &job.value, sizeof(job.value), nullptr, nullptr)) return setupFailed;

    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof(startup);
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = inputRead.value;
    startup.StartupInfo.hStdOutput = outputWrite.value;
    startup.StartupInfo.hStdError = errorWrite.value;
    startup.lpAttributeList = attributes.value;
    PROCESS_INFORMATION child{};
    auto command = L"\"" + path + L"\" " + arguments;
    if (!CreateProcessW(path.c_str(), command.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT,
                        nullptr, nullptr, &startup.StartupInfo, &child)) return setupFailed;
    Handle childProcess(child.hProcess), childThread(child.hThread);
    inputRead.close();
    outputWrite.close();
    errorWrite.close();

    volatile LONG failure = 0;
    PipeCopy input{GetStdHandle(STD_INPUT_HANDLE), inputWrite.value, failed.value, 4096, &failure};
    inputWrite.value = nullptr; // The input pump owns the handle that signals provider EOF.
    PipeCopy output{outputRead.value, GetStdHandle(STD_OUTPUT_HANDLE), failed.value, stdoutLimit, &failure};
    PipeCopy errors{errorRead.value, GetStdHandle(STD_ERROR_HANDLE), failed.value, stderrLimit, &failure};
    Handle writer(CreateThread(nullptr, 0, copyWorkerInput, &input, 0, nullptr));
    Handle reader(CreateThread(nullptr, 0, copyPipe, &output, 0, nullptr));
    Handle errorReader(CreateThread(nullptr, 0, copyPipe, &errors, 0, nullptr));
    if (!writer || !reader || !errorReader) ExitProcess(setupFailed);

    HANDLE wait[]{failed.value, owner.value, childProcess.value};
    const DWORD stopped = WaitForMultipleObjects(ARRAYSIZE(wait), wait, FALSE, timeout);
    job.close();
    if (stopped == WAIT_TIMEOUT) ExitProcess(timedOut);
    if (stopped == WAIT_OBJECT_0 + 1) ExitProcess(ownerStopped);
    if (stopped == WAIT_OBJECT_0) ExitProcess(static_cast<DWORD>(InterlockedCompareExchange(&failure, 0, 0)));
    if (stopped != WAIT_OBJECT_0 + 2) ExitProcess(pipeFailed);

    HANDLE readers[]{reader.value, errorReader.value};
    if (WaitForMultipleObjects(ARRAYSIZE(readers), readers, TRUE, 1000) != WAIT_OBJECT_0) ExitProcess(pipeFailed);
    const LONG pipeFailure = InterlockedCompareExchange(&failure, 0, 0);
    if (pipeFailure) ExitProcess(static_cast<DWORD>(pipeFailure));
    DWORD status = 0;
    ExitProcess(GetExitCodeProcess(childProcess.value, &status) && status == 0 ? 0 : fixtureFailed);
}

bool cliPath(const std::wstring& path, const wchar_t* expected) {
    if (path.size() < 4 || path.find(L'"') != std::wstring::npos) return false;
    if (path[1] != L':' || path[2] != L'\\') return false;
    const auto name = path.find_last_of(L'\\');
    return _wcsicmp(path.c_str() + name + 1, expected) == 0;
}
}

int wmain(int argc, wchar_t* argv[]) {
    if (argc == 2 && std::wcscmp(argv[1], L"--locate-codex") == 0) return locateCodex();
    if (argc == 3 && std::wcscmp(argv[1], L"--fixture") == 0) return runFixture(argv[2]);
    if (argc < 5) return setupFailed;
    wchar_t* end = nullptr;
    const DWORD pid = std::wcstoul(argv[3], &end, 10);
    if (!pid || *end) return setupFailed;
    const DWORD timeout = std::wcstoul(argv[4], &end, 10);
    if (!timeout || timeout > 30'000 || *end) return setupFailed;
    const std::wstring mode = argv[2];
    if (argc == 5 && std::wcscmp(argv[1], L"--run") == 0) {
        if (mode != L"echo" && mode != L"eof" && mode != L"dpapi" && mode != L"stderr" && mode != L"tree") return setupFailed;
        return runContained(executablePath(), L"--fixture " + mode, pid, timeout);
    }
    if (argc != 6 || std::wcscmp(argv[1], L"--cli") != 0) return setupFailed;
    const std::wstring path = argv[5];
    if (mode == L"codex" && cliPath(path, L"codex.exe")) return runContained(path, L"app-server --listen stdio://", pid, timeout);
    if (mode == L"orca-accounts" && cliPath(path, L"orca.exe")) return runContained(path, L"account list --json", pid, timeout);
    if (!cliPath(path, L"agy.exe")) return setupFailed;
    if (mode == L"agy-version") return runContained(path, L"--version", pid, timeout);
    if (mode == L"agy-usage") return runContained(path, L"-p /usage --output-format json", pid, timeout);
    return setupFailed;
}
