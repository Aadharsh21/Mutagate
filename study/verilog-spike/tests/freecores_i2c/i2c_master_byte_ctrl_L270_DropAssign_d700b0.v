// Generated test. Before the last clock edge, dout must be 00000000.
`default_nettype wire
module kill_tb;
  reg clk = 0;
  reg [6:0] my_addr;
  reg rst;
  reg nReset;
  reg ena;
  reg [15:0] clk_cnt;
  reg start;
  reg stop;
  reg read;
  reg write;
  reg ack_in;
  reg [7:0] din;
  reg scl_i;
  reg sl_cont;
  reg sda_i;
  reg slave_en;
  wire cmd_ack;
  wire ack_out;
  wire [7:0] dout;
  wire i2c_busy;
  wire i2c_al;
  wire scl_o;
  wire scl_oen;
  wire sda_o;
  wire sda_oen;
  wire slave_dat_req;
  wire slave_dat_avail;
  wire slave_act;
  wire slave_cmd_ack;
  i2c_master_byte_ctrl dut(.clk(clk), .my_addr(my_addr), .rst(rst), .nReset(nReset), .ena(ena), .clk_cnt(clk_cnt), .start(start), .stop(stop), .read(read), .write(write), .ack_in(ack_in), .din(din), .scl_i(scl_i), .sl_cont(sl_cont), .sda_i(sda_i), .slave_en(slave_en), .cmd_ack(cmd_ack), .ack_out(ack_out), .dout(dout), .i2c_busy(i2c_busy), .i2c_al(i2c_al), .scl_o(scl_o), .scl_oen(scl_oen), .sda_o(sda_o), .sda_oen(sda_oen), .slave_dat_req(slave_dat_req), .slave_dat_avail(slave_dat_avail), .slave_act(slave_act), .slave_cmd_ack(slave_cmd_ack));
  task tick(input integer n); repeat (n) begin #5 clk = 1; #5 clk = 0; end endtask
  initial begin
    my_addr = 7'b0000000; rst = 1'b0; nReset = 1'b0; ena = 1'b0; clk_cnt = 16'b0000000000000000; start = 1'b0; stop = 1'b0; read = 1'b0; write = 1'b0; ack_in = 1'b0; din = 8'b00000000; scl_i = 1'b0; sl_cont = 1'b0; sda_i = 1'b0; slave_en = 1'b0;
    tick(3);
    my_addr = 7'b0000100; ena = 1'b1; start = 1'b1; sl_cont = 1'b1;
    tick(1);
    my_addr = 7'b0000000; nReset = 1'b1; ena = 1'b0; start = 1'b0; stop = 1'b1; read = 1'b1; sl_cont = 1'b0;
    tick(1);
    my_addr = 7'b0000001; rst = 1'b1; ena = 1'b1; start = 1'b1; stop = 1'b0; read = 1'b0;
    tick(1);
    rst = 1'b0; ena = 1'b0; clk_cnt = 16'b0100000000000000; din = 8'b10000000; sl_cont = 1'b1;
    tick(1);
    my_addr = 7'b0000000; clk_cnt = 16'b0000000000000000; din = 8'b00000000;
    #4 if (dout !== 8'b00000000) begin $display("FAIL: dout = %b, expected 00000000", dout); $fatal(1); end
    $display("PASS"); $finish;
  end
endmodule
