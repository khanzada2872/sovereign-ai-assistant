#include <iostream>
#include <string>

int main(int argc, char* argv[]) {
    if (argc != 2 || std::string(argv[1]) != "open_home_folder") {
        std::cerr << "Action is not allowlisted.\n";
        return 2;
    }

    std::cout << "allowed:open_home_folder\n";
    return 0;
}
